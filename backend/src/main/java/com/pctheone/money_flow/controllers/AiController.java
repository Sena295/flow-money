package com.pctheone.money_flow.controllers;

import com.pctheone.money_flow.services.AdvisorService;
import com.pctheone.money_flow.services.FinanceAssistantService;
import com.pctheone.money_flow.services.InsightsService;
import com.pctheone.money_flow.services.GeminiService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** Assistente de IA (Gemini) da aba "Assistente". */
@RestController
@RequestMapping("/api/ai")
public class AiController {

    @Autowired
    GeminiService gemini;

    @Autowired
    FinanceAssistantService assistant;

    @Autowired
    InsightsService insights;

    @Autowired
    AdvisorService advisor;

    @Autowired
    com.pctheone.money_flow.services.ReceiptService receipts;

    @GetMapping("/status")
    public Map<String, Object> status() {
        return Map.of("configured", gemini.isConfigured(), "model", gemini.model(), "reserva", gemini.fallbackStatus());
    }

    /** Números (gasto diário do VR, folga, alertas) + dica da IA quando configurada. */
    @GetMapping("/insights")
    public Map<String, Object> insights() {
        Map<String, Object> out = new java.util.LinkedHashMap<>(insights.compute());
        out.put("advice", advisor.advice());
        return out;
    }

    /** Envia agora o resumo do dia ao Telegram vinculado. */
    @PostMapping("/briefing")
    public ResponseEntity<Map<String, Object>> briefing() {
        return ResponseEntity.ok(Map.of("sent", advisor.sendBriefing()));
    }

    /** Começa uma conversa nova (esquece o contexto das últimas mensagens). */
    @PostMapping("/reset")
    public Map<String, Object> reset() {
        assistant.reset("web");
        return Map.of("ok", true);
    }

    /** Foto de comprovante/nota: {image: base64, mime: image/jpeg} -> lançamento sugerido. */
    @PostMapping("/receipt")
    public ResponseEntity<Map<String, Object>> receipt(@RequestBody Map<String, String> request) {
        if (!gemini.isConfigured()) return ResponseEntity.status(503).body(Map.of("erro", "IA não configurada."));
        try {
            byte[] bytes = java.util.Base64.getDecoder().decode(request.getOrDefault("image", ""));
            String mime = request.getOrDefault("mime", "image/jpeg");
            if (bytes.length == 0 || bytes.length > 8_000_000 || !mime.startsWith("image/")) {
                return ResponseEntity.badRequest().body(Map.of("erro", "Imagem inválida ou grande demais."));
            }
            return ResponseEntity.ok(receipts.extract(bytes, mime));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("erro", "Imagem inválida."));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(424).body(Map.of("erro", String.valueOf(e.getMessage())));
        }
    }

    @Autowired
    com.pctheone.money_flow.services.ChatHistoryService history;

    /** Pergunta ao assistente. {question, conversation?}: sem número, abre uma conversa nova; a resposta devolve o número. */
    @PostMapping("/chat")
    public ResponseEntity<Map<String, Object>> chat(@RequestBody Map<String, Object> request) {
        String question = String.valueOf(request.getOrDefault("question", "")).trim();
        if (question.isEmpty()) return ResponseEntity.badRequest().body(Map.of("message", "Escreva uma pergunta."));
        if (!gemini.isConfigured()) {
            return ResponseEntity.status(503).body(Map.of("message", "IA não configurada: defina GEMINI_API_KEY no .env e recrie o backend."));
        }
        long conversation;
        try {
            Object c = request.get("conversation");
            conversation = c == null || String.valueOf(c).isBlank() || "null".equals(String.valueOf(c)) ? history.newConversation() : Long.parseLong(String.valueOf(c));
        } catch (NumberFormatException e) {
            conversation = history.newConversation();
        }
        String channel = "web-" + conversation;
        // Conversa retomada depois de reinício ou de horas: devolve o contexto das últimas trocas à IA.
        assistant.seedIfEmpty(channel, history.messages(conversation).stream()
                .map(m -> new String[]{"user".equals(m.get("role")) ? "Usuário" : "Assistente", String.valueOf(m.get("text"))}).toList());
        try {
            String answer = assistant.chat(channel, question);
            history.add(conversation, "user", question);
            history.add(conversation, "ai", answer);
            return ResponseEntity.ok(Map.of("answer", answer, "conversation", conversation));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(424).body(Map.of("message", e.getMessage()));
        }
    }

    @org.springframework.beans.factory.annotation.Value("${WHISPER_URL:http://voz:9000}")
    private String whisperUrl;

    private final java.net.http.HttpClient whisperHttp = java.net.http.HttpClient.newBuilder()
            .connectTimeout(java.time.Duration.ofSeconds(5)).build();

    /** Voz para texto (faster-whisper em serviço interno): recebe o áudio cru e devolve {texto}. */
    @PostMapping(value = "/transcribe", consumes = org.springframework.http.MediaType.ALL_VALUE)
    public ResponseEntity<Map<String, Object>> transcribe(@RequestBody byte[] audio) {
        if (audio == null || audio.length < 800 || audio.length > 12_000_000) {
            return ResponseEntity.badRequest().body(Map.of("message", "Não ouvi nada. Segure o botão e fale de novo."));
        }
        try {
            java.net.http.HttpRequest request = java.net.http.HttpRequest.newBuilder()
                    .uri(java.net.URI.create(whisperUrl + "/transcribe")).timeout(java.time.Duration.ofSeconds(100))
                    .header("Content-Type", "application/octet-stream")
                    .POST(java.net.http.HttpRequest.BodyPublishers.ofByteArray(audio)).build();
            java.net.http.HttpResponse<String> r = whisperHttp.send(request, java.net.http.HttpResponse.BodyHandlers.ofString());
            tools.jackson.databind.JsonNode json = new tools.jackson.databind.ObjectMapper().readTree(r.body());
            if (r.statusCode() == 503) {
                return ResponseEntity.status(503).body(Map.of("message", "A voz está carregando (primeira vez baixa o modelo). Tente de novo em 1 minuto."));
            }
            if (r.statusCode() != 200 || !json.path("ok").asBoolean(false)) {
                return ResponseEntity.status(424).body(Map.of("message", "Não consegui transcrever o áudio."));
            }
            return ResponseEntity.ok(Map.of("texto", json.path("texto").asString("")));
        } catch (java.io.IOException e) {
            return ResponseEntity.status(503).body(Map.of("message", "Serviço de voz indisponível agora."));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return ResponseEntity.status(503).body(Map.of("message", "Transcrição interrompida."));
        }
    }

    /** Lista das conversas salvas (mais recente primeiro). */
    @GetMapping("/history")
    public Map<String, Object> conversations() {
        return Map.of("conversas", history.conversations());
    }

    @GetMapping("/history/{id}")
    public Map<String, Object> conversation(@org.springframework.web.bind.annotation.PathVariable long id) {
        return Map.of("id", id, "mensagens", history.messages(id));
    }

    @org.springframework.web.bind.annotation.DeleteMapping("/history/{id}")
    public Map<String, Object> deleteConversation(@org.springframework.web.bind.annotation.PathVariable long id) {
        history.delete(id);
        assistant.reset("web-" + id);
        return Map.of("ok", true);
    }
}
