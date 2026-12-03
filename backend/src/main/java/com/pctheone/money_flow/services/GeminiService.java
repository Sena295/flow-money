package com.pctheone.money_flow.services;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Base64;
import java.util.List;

/** Cliente mínimo da API Gemini (generateContent): texto, áudio e chamada de ferramentas (function calling). */
@Service
public class GeminiService {

    private static final Logger log = LoggerFactory.getLogger(GeminiService.class);
    private static final int MAX_TOOL_ROUNDS = 6;

    /** Ferramenta que o Gemini pode chamar; {@code parameters} é um JSON Schema (type OBJECT). */
    public record Tool(String name, String description, ObjectNode parameters) {}

    /** Executa uma ferramenta e devolve o resultado (qualquer objeto serializável em JSON). */
    public interface ToolRunner {
        Object run(String name, JsonNode args);
    }

    @Value("${gemini.api-key:}")
    private String apiKey;

    @Value("${gemini.model:gemini-3.5-flash}")
    private String model;

    /** Modelos de reserva, separados por vírgula: usados quando a cota diária do principal acaba. */
    @Value("${gemini.fallback-models:gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.7-flash}")
    private String fallbackModels;

    @Value("${gemini.base-url:https://generativelanguage.googleapis.com/v1beta}")
    private String baseUrl;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final ObjectMapper mapper = new ObjectMapper();

    @org.springframework.beans.factory.annotation.Autowired
    private LlmFallbackService fallback;

    private boolean geminiKeyPresent() {
        return apiKey != null && !apiKey.isBlank();
    }

    /** Há IA para responder: o Gemini ou algum provedor de reserva. */
    public boolean isConfigured() {
        return geminiKeyPresent() || fallback.isConfigured();
    }

    public java.util.List<java.util.Map<String, Object>> fallbackStatus() {
        return fallback.status();
    }

    /** Algum modelo do Gemini fora do esfriamento (cota diária ainda não esgotada). */
    private boolean geminiReady() {
        long now = System.currentTimeMillis();
        return geminiKeyPresent() && (modelOrder().stream().anyMatch(m -> cooldownUntil.getOrDefault(m, 0L) <= now));
    }

    public String model() {
        return model;
    }

    /** Pergunta em texto. */
    public String generate(String systemInstruction, String userText) {
        return generateWithTools(systemInstruction, userText, List.of(), null);
    }

    /** Imagem ou PDF (comprovante, nota fiscal): o modelo lê o conteúdo e responde segundo a instrução. */
    public String generateFromMedia(String systemInstruction, byte[] data, String mimeType) {
        return generateFromAudio(systemInstruction, data, mimeType);
    }

    /** Áudio (ex.: nota de voz do Telegram): o próprio Gemini transcreve e responde segundo a instrução. */
    public String generateFromAudio(String systemInstruction, byte[] audio, String mimeType) {
        ObjectNode inline = mapper.createObjectNode()
                .put("mime_type", mimeType)
                .put("data", Base64.getEncoder().encodeToString(audio));
        ObjectNode part = mapper.createObjectNode();
        part.set("inline_data", inline);
        ArrayNode contents = mapper.createArrayNode();
        contents.add(userContent(part));
        return converse(systemInstruction, contents, List.of(), null);
    }

    /**
     * Conversa em que o modelo pode chamar ferramentas (consultas e cálculos do app) quantas vezes precisar,
     * até um limite de rodadas, antes de responder em texto.
     */
    public String generateWithTools(String systemInstruction, String userText, List<Tool> tools, ToolRunner runner) {
        // Gemini primeiro; sem cota (todos os modelos esfriando) ou com erro, passa para os provedores de reserva.
        if (geminiKeyPresent() && (geminiReady() || !fallback.isConfigured())) {
            ArrayNode contents = mapper.createArrayNode();
            contents.add(userContent(mapper.createObjectNode().put("text", userText)));
            try {
                return converse(systemInstruction, contents, tools, runner);
            } catch (IllegalStateException e) {
                if (!fallback.isConfigured()) throw e;
                log.warn("Gemini falhou ({}); usando a IA de reserva", e.getMessage());
            }
        }
        if (!fallback.isConfigured()) throw new IllegalStateException("Nenhuma IA configurada no .env.");
        return fallback.converse(systemInstruction, userText, tools, runner);
    }

    private ObjectNode userContent(ObjectNode part) {
        ObjectNode content = mapper.createObjectNode().put("role", "user");
        content.putArray("parts").add(part);
        return content;
    }

    private String converse(String systemInstruction, ArrayNode contents, List<Tool> tools, ToolRunner runner) {
        if (!geminiKeyPresent()) {
            throw new IllegalStateException("GEMINI_API_KEY não configurada no .env.");
        }
        for (int round = 0; round <= MAX_TOOL_ROUNDS; round++) {
            ObjectNode body = mapper.createObjectNode();
            if (systemInstruction != null && !systemInstruction.isBlank()) {
                body.putObject("system_instruction").putArray("parts").addObject().put("text", systemInstruction);
            }
            body.set("contents", contents);
            body.putObject("generationConfig").put("temperature", 0.2);
            if (!tools.isEmpty() && round < MAX_TOOL_ROUNDS) {
                ArrayNode decls = body.putArray("tools").addObject().putArray("function_declarations");
                for (Tool t : tools) {
                    ObjectNode d = decls.addObject();
                    d.put("name", t.name());
                    d.put("description", t.description());
                    d.set("parameters", t.parameters());
                }
            }

            JsonNode content = post(body).path("candidates").path(0).path("content");
            JsonNode parts = content.path("parts");
            List<JsonNode> calls = new java.util.ArrayList<>();
            StringBuilder text = new StringBuilder();
            for (JsonNode p : parts) {
                if (p.has("functionCall")) calls.add(p.path("functionCall"));
                else text.append(p.path("text").asString(""));
            }
            if (calls.isEmpty() || runner == null) return text.toString().trim();

            // Devolve a resposta do modelo como veio (preserva as assinaturas de raciocínio do Gemini 3)
            // e responde cada chamada de ferramenta.
            contents.add(content);
            ObjectNode reply = mapper.createObjectNode().put("role", "user");
            ArrayNode replyParts = reply.putArray("parts");
            for (JsonNode call : calls) {
                String name = call.path("name").asString("");
                Object result;
                try {
                    result = runner.run(name, call.path("args"));
                } catch (RuntimeException e) {
                    log.warn("Ferramenta {} falhou: {}", name, e.getMessage());
                    result = java.util.Map.of("erro", String.valueOf(e.getMessage()));
                }
                ObjectNode fr = replyParts.addObject().putObject("functionResponse");
                fr.put("name", name);
                fr.putObject("response").set("result", mapper.valueToTree(result));
            }
            contents.add(reply);
        }
        throw new IllegalStateException("A IA precisou de consultas demais para responder. Reformule a pergunta.");
    }

    /** Sinaliza que este modelo não serve agora (cota diária, indisponível): tenta o próximo e esfria este por um tempo. */
    private static final class SwitchModel extends IllegalStateException {
        final long cooldownMs;
        SwitchModel(String message, long cooldownMs) { super(message); this.cooldownMs = cooldownMs; }
    }

    private final java.util.Map<String, Long> cooldownUntil = new java.util.concurrent.ConcurrentHashMap<>();

    /** Modelo principal primeiro, depois os de reserva (cada um tem cota própria no plano gratuito). */
    private List<String> modelOrder() {
        java.util.LinkedHashSet<String> all = new java.util.LinkedHashSet<>();
        all.add(model);
        for (String m : fallbackModels.split(",")) if (!m.isBlank()) all.add(m.trim());
        long now = System.currentTimeMillis();
        List<String> ready = all.stream().filter(m -> cooldownUntil.getOrDefault(m, 0L) <= now).toList();
        return ready.isEmpty() ? List.copyOf(all) : ready;
    }

    private JsonNode post(ObjectNode body) {
        IllegalStateException last = null;
        for (String m : modelOrder()) {
            try {
                return postTo(m, body);
            } catch (SwitchModel e) {
                cooldownUntil.put(m, System.currentTimeMillis() + e.cooldownMs);
                log.warn("Modelo {} indisponível ({}); tentando o próximo", m, e.getMessage());
                last = e;
            }
        }
        throw last != null ? new IllegalStateException(last.getMessage()) : new IllegalStateException("Nenhum modelo de IA disponível.");
    }

    /** POST a um modelo, com novas tentativas em picos de demanda. Limite total ~80 s por modelo. */
    private JsonNode postTo(String useModel, ObjectNode body) {
        try {
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(baseUrl + "/models/" + useModel + ":generateContent"))
                    .timeout(Duration.ofSeconds(25))
                    .header("Content-Type", "application/json")
                    .header("x-goog-api-key", apiKey)
                    .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)))
                    .build();
            HttpResponse<String> response = null;
            for (int attempt = 1; attempt <= 3; attempt++) {
                try {
                    response = http.send(request, HttpResponse.BodyHandlers.ofString());
                } catch (java.net.http.HttpTimeoutException e) {
                    log.warn("Gemini ({}) sem resposta em 25 s (tentativa {}/3)", useModel, attempt);
                    if (attempt == 3) throw new SwitchModel("sem resposta", 60_000);
                    continue;
                }
                int status = response.statusCode();
                String text = response.body();
                // Cota DIÁRIA esgotada: repetir não adianta, vai para o próximo modelo já.
                if (status == 429 && (text.contains("PerDay") || text.contains("per day"))) {
                    long ms = 3_600_000L;
                    java.util.regex.Matcher h = java.util.regex.Pattern.compile("retry in (\\d+)h(\\d+)m").matcher(text);
                    if (h.find()) ms = Math.min((Long.parseLong(h.group(1)) * 60 + Long.parseLong(h.group(2))) * 60_000L, 6 * 3_600_000L);
                    throw new SwitchModel("cota diária esgotada", ms);
                }
                if (status == 404) throw new SwitchModel("modelo indisponível", 3_600_000L);
                boolean transientError = status == 429 || status == 500 || status == 502 || status == 503 || status == 504;
                if (status == 200 || !transientError || attempt == 3) break;
                long waitMs = attempt * 1500L;
                if (status == 429) {
                    java.util.regex.Matcher m = java.util.regex.Pattern.compile("\"retryDelay\"\\s*:\\s*\"(\\d+)").matcher(text);
                    if (m.find()) waitMs = Math.min(Long.parseLong(m.group(1)), 20L) * 1000L;
                }
                log.warn("Gemini ({}) HTTP {} (tentativa {}/3), repetindo em {} ms", useModel, status, attempt, waitMs);
                Thread.sleep(waitMs);
            }
            int status = response == null ? 0 : response.statusCode();
            if (status != 200) {
                String detail = response == null ? "" : response.body().replaceAll("\\s+", " ");
                log.warn("Gemini ({}) HTTP {}: {}", useModel, status, detail.length() > 500 ? detail.substring(0, 500) : detail);
                if (status == 429 || status == 503) throw new SwitchModel("HTTP " + status, 60_000);
                throw new IllegalStateException("A IA não respondeu (erro " + status + "). Tente de novo.");
            }
            return mapper.readTree(response.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Chamada ao Gemini interrompida.", e);
        } catch (java.io.IOException e) {
            throw new IllegalStateException("Falha de rede ao chamar o Gemini: " + e.getMessage(), e);
        }
    }
}
