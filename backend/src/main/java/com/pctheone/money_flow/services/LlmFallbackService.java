package com.pctheone.money_flow.services;

import jakarta.annotation.PostConstruct;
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
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Reserva do Gemini: quando a cota dele acaba, a pergunta segue para os próximos provedores, na ordem de {@code AI_PROVIDER_ORDER}.
 * Falam o protocolo "OpenAI" (OpenRouter, Hugging Face, Ollama e outros) ou o da Anthropic (Claude), todos com chamada de ferramentas.
 * Provedor sem chave fica de fora; o que falha esfria por um tempo e o próximo assume.
 */
@Service
public class LlmFallbackService {

    private static final Logger log = LoggerFactory.getLogger(LlmFallbackService.class);
    private static final int MAX_TOOL_ROUNDS = 6;

    private record Provider(String name, String kind, String baseUrl, String key, List<String> models) {}

    @Value("${AI_PROVIDER_ORDER:openrouter,huggingface,ollama,anthropic}")
    private String order;
    @Value("${OPENROUTER_API_KEY:}")
    private String openrouterKey;
    @Value("${OPENROUTER_MODELS:nvidia/nemotron-3-ultra-550b-a55b:free,openrouter/free,google/gemma-4-31b-it:free}")
    private String openrouterModels;
    @Value("${HF_TOKEN:}")
    private String hfToken;
    @Value("${HF_MODELS:Qwen/Qwen2.5-72B-Instruct,Qwen/Qwen3-235B-A22B-Instruct-2507}")
    private String hfModels;
    @Value("${OLLAMA_BASE_URL:http://host.docker.internal:11434/v1}")
    private String ollamaUrl;
    @Value("${OLLAMA_MODELS:}")
    private String ollamaModels;
    @Value("${ANTHROPIC_API_KEY:}")
    private String anthropicKey;
    @Value("${ANTHROPIC_MODELS:claude-haiku-5-5,claude-sonnet-5-5}")
    private String anthropicModels;

    private final List<Provider> providers = new ArrayList<>();
    private final Map<String, Long> cooldownUntil = new ConcurrentHashMap<>();
    private final Map<String, String> lastError = new ConcurrentHashMap<>();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    private final ObjectMapper mapper = new ObjectMapper();

    /** Falha deste modelo/provedor: esfria e passa para o próximo. */
    private static final class Skip extends RuntimeException {
        final long cooldownMs;
        Skip(String message, long cooldownMs) { super(message); this.cooldownMs = cooldownMs; }
    }

    @PostConstruct
    void init() {
        for (String name : order.split(",")) {
            switch (name.trim().toLowerCase()) {
                case "openrouter" -> add("openrouter", "openai", "https://openrouter.ai/api/v1", openrouterKey, openrouterModels, true);
                case "huggingface" -> add("huggingface", "openai", "https://router.huggingface.co/v1", hfToken, hfModels, true);
                case "ollama" -> add("ollama", "openai", ollamaUrl, "", ollamaModels, false);
                case "anthropic" -> add("anthropic", "anthropic", "https://api.anthropic.com/v1", anthropicKey, anthropicModels, true);
                default -> { }
            }
        }
        log.info("IA de reserva: {}", providers.stream().map(Provider::name).toList());
    }

    private void add(String name, String kind, String url, String key, String models, boolean needsKey) {
        List<String> list = java.util.Arrays.stream(models.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
        if (list.isEmpty() || (needsKey && (key == null || key.isBlank()))) return;
        providers.add(new Provider(name, kind, url, key == null ? "" : key.trim(), list));
    }

    public boolean isConfigured() {
        return !providers.isEmpty();
    }

    /** Para a tela de status: quem está configurado, esfriando ou com erro. */
    public List<Map<String, Object>> status() {
        long now = System.currentTimeMillis();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Provider p : providers) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("provedor", p.name());
            m.put("modelos", p.models());
            long until = cooldownUntil.getOrDefault(p.name(), 0L);
            m.put("disponivel", until <= now);
            if (lastError.containsKey(p.name())) m.put("ultimo_erro", lastError.get(p.name()));
            out.add(m);
        }
        return out;
    }

    /** Responde com o primeiro provedor que funcionar. */
    public String converse(String system, String user, List<GeminiService.Tool> tools, GeminiService.ToolRunner runner) {
        long now = System.currentTimeMillis();
        String lastMessage = null;
        for (Provider p : providers) {
            if (cooldownUntil.getOrDefault(p.name(), 0L) > now) continue;
            for (String model : p.models()) {
                String key = p.name() + "/" + model;
                if (cooldownUntil.getOrDefault(key, 0L) > System.currentTimeMillis()) continue;
                try {
                    String answer = "anthropic".equals(p.kind()) ? anthropic(p, model, system, user, tools, runner)
                            : openai(p, model, system, user, tools, runner);
                    lastError.remove(p.name());
                    log.info("Resposta da IA de reserva: {}", key);
                    return answer;
                } catch (Skip e) {
                    lastMessage = key + ": " + e.getMessage();
                    lastError.put(p.name(), e.getMessage());
                    log.warn("IA de reserva {} indisponível ({})", key, e.getMessage());
                    // chave inválida ou sem crédito vale para o provedor todo; o resto, só para o modelo
                    if (e.cooldownMs >= 3_600_000L) { cooldownUntil.put(p.name(), System.currentTimeMillis() + e.cooldownMs); break; }
                    cooldownUntil.put(key, System.currentTimeMillis() + e.cooldownMs);
                }
            }
        }
        throw new IllegalStateException("Nenhuma IA disponível agora" + (lastMessage == null ? "." : " (" + lastMessage + ")."));
    }

    // ---- protocolo OpenAI (OpenRouter, Hugging Face, Ollama) ----

    private String openai(Provider p, String model, String system, String user, List<GeminiService.Tool> tools, GeminiService.ToolRunner runner) {
        ArrayNode messages = mapper.createArrayNode();
        if (system != null && !system.isBlank()) messages.addObject().put("role", "system").put("content", system);
        messages.addObject().put("role", "user").put("content", user);
        for (int round = 0; round <= MAX_TOOL_ROUNDS; round++) {
            ObjectNode body = mapper.createObjectNode().put("model", model).put("temperature", 0.2);
            body.set("messages", messages);
            if (!tools.isEmpty() && runner != null && round < MAX_TOOL_ROUNDS) {
                ArrayNode arr = body.putArray("tools");
                for (GeminiService.Tool t : tools) {
                    ObjectNode f = arr.addObject().put("type", "function").putObject("function");
                    f.put("name", t.name()).put("description", t.description());
                    f.set("parameters", lowerTypes(t.parameters().deepCopy()));
                }
            }
            JsonNode message = send(p, "/chat/completions", body, "openai").path("choices").path(0).path("message");
            JsonNode calls = message.path("tool_calls");
            if (!calls.isArray() || calls.isEmpty() || runner == null) {
                String text = message.path("content").asString("").replaceAll("(?s)<think>.*?</think>", "").trim();
                if (text.isEmpty()) throw new Skip("resposta vazia", 120_000);
                return text;
            }
            messages.add(message);
            for (JsonNode call : calls) {
                String name = call.path("function").path("name").asString("");
                Object result;
                try {
                    JsonNode args = mapper.readTree(call.path("function").path("arguments").asString("{}"));
                    result = runner.run(name, args);
                } catch (RuntimeException e) {
                    log.warn("Ferramenta {} falhou: {}", name, e.getMessage());
                    result = Map.of("erro", String.valueOf(e.getMessage()));
                }
                messages.addObject().put("role", "tool").put("tool_call_id", call.path("id").asString(""))
                        .put("content", mapper.writeValueAsString(result));
            }
        }
        throw new IllegalStateException("A IA precisou de consultas demais para responder. Reformule a pergunta.");
    }

    // ---- protocolo da Anthropic (Claude) ----

    private String anthropic(Provider p, String model, String system, String user, List<GeminiService.Tool> tools, GeminiService.ToolRunner runner) {
        ArrayNode messages = mapper.createArrayNode();
        messages.addObject().put("role", "user").put("content", user);
        for (int round = 0; round <= MAX_TOOL_ROUNDS; round++) {
            ObjectNode body = mapper.createObjectNode().put("model", model).put("max_tokens", 2048).put("temperature", 0.2);
            if (system != null && !system.isBlank()) body.put("system", system);
            body.set("messages", messages);
            if (!tools.isEmpty() && runner != null && round < MAX_TOOL_ROUNDS) {
                ArrayNode arr = body.putArray("tools");
                for (GeminiService.Tool t : tools) {
                    ObjectNode d = arr.addObject().put("name", t.name()).put("description", t.description());
                    d.set("input_schema", lowerTypes(t.parameters().deepCopy()));
                }
            }
            JsonNode content = send(p, "/messages", body, "anthropic").path("content");
            StringBuilder text = new StringBuilder();
            List<JsonNode> uses = new ArrayList<>();
            for (JsonNode block : content) {
                if ("tool_use".equals(block.path("type").asString(""))) uses.add(block);
                else text.append(block.path("text").asString(""));
            }
            if (uses.isEmpty() || runner == null) {
                if (text.toString().isBlank()) throw new Skip("resposta vazia", 120_000);
                return text.toString().trim();
            }
            messages.addObject().put("role", "assistant").set("content", content);
            ArrayNode results = messages.addObject().put("role", "user").putArray("content");
            for (JsonNode use : uses) {
                String name = use.path("name").asString("");
                Object result;
                try {
                    result = runner.run(name, use.path("input"));
                } catch (RuntimeException e) {
                    log.warn("Ferramenta {} falhou: {}", name, e.getMessage());
                    result = Map.of("erro", String.valueOf(e.getMessage()));
                }
                results.addObject().put("type", "tool_result").put("tool_use_id", use.path("id").asString(""))
                        .put("content", mapper.writeValueAsString(result));
            }
        }
        throw new IllegalStateException("A IA precisou de consultas demais para responder. Reformule a pergunta.");
    }

    // ---- comum ----

    /** O esquema das ferramentas vem no estilo do Gemini (tipos em maiúsculas); os outros pedem minúsculas. */
    private JsonNode lowerTypes(JsonNode n) {
        if (n instanceof ObjectNode o) {
            if (o.path("type").isString()) o.put("type", o.path("type").asString("").toLowerCase());
            o.properties().forEach(e -> lowerTypes(e.getValue()));
        } else if (n instanceof ArrayNode a) {
            a.forEach(this::lowerTypes);
        }
        return n;
    }

    private JsonNode send(Provider p, String path, ObjectNode body, String kind) {
        try {
            HttpRequest.Builder rb = HttpRequest.newBuilder()
                    .uri(URI.create(p.baseUrl() + path))
                    .timeout(Duration.ofSeconds("ollama".equals(p.name()) ? 240 : 60))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)));
            if ("anthropic".equals(kind)) rb.header("x-api-key", p.key()).header("anthropic-version", "2023-06-01");
            else if (!p.key().isEmpty()) rb.header("Authorization", "Bearer " + p.key());
            HttpResponse<String> r = http.send(rb.build(), HttpResponse.BodyHandlers.ofString());
            int s = r.statusCode();
            if (s == 200) return mapper.readTree(r.body());
            String detail = r.body().replaceAll("\\s+", " ");
            log.warn("{} HTTP {}: {}", p.name(), s, detail.length() > 300 ? detail.substring(0, 300) : detail);
            if (s == 401 || s == 403) throw new Skip("chave recusada (HTTP " + s + ")", 6 * 3_600_000L);
            if (s == 402) throw new Skip("sem crédito (HTTP 402)", 6 * 3_600_000L);
            if (s == 429) throw new Skip("limite de uso (HTTP 429)", 600_000);
            if (s == 404 || s == 400) throw new Skip("modelo não aceito (HTTP " + s + ")", 3_600_000L / 2);
            throw new Skip("HTTP " + s, 120_000);
        } catch (java.net.http.HttpTimeoutException e) {
            throw new Skip("sem resposta", 120_000);
        } catch (java.io.IOException e) {
            throw new Skip("sem conexão (" + e.getClass().getSimpleName() + ")", 120_000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Chamada interrompida.", e);
        }
    }
}
