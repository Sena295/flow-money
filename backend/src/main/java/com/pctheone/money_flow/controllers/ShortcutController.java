package com.pctheone.money_flow.controllers;

import com.pctheone.money_flow.services.ShortcutService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * Integração com o app Atalhos (Apple Pay). {@code /options} e {@code /payment} usam a chave do atalho no cabeçalho
 * {@code X-Flux-Key}; {@code /key} (gerar, revogar, status) exige o login normal e é usado na tela Configurações.
 */
@RestController
@RequestMapping("/api/shortcuts")
public class ShortcutController {

    @Autowired
    ShortcutService shortcuts;

    @GetMapping("/options")
    public ResponseEntity<Object> options(@RequestHeader(value = "X-Flux-Key", required = false) String key) {
        if (!shortcuts.isValidKey(key)) return ResponseEntity.status(401).body(Map.of("message", "Chave do atalho inválida."));
        return ResponseEntity.ok(shortcuts.options());
    }

    @PostMapping("/payment")
    public ResponseEntity<Object> payment(@RequestHeader(value = "X-Flux-Key", required = false) String key,
                                          @RequestBody Map<String, String> body) {
        if (!shortcuts.isValidKey(key)) return ResponseEntity.status(401).body(Map.of("message", "Chave do atalho inválida."));
        try {
            return ResponseEntity.ok(shortcuts.registerPayment(body));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("message", "Não entendi o valor do pagamento (" + e.getMessage() + ")."));
        }
    }

    /** Atalho "Registrar no Flux": só uma frase; a IA decide se é gasto ou entrada. */
    @PostMapping("/note")
    public ResponseEntity<Object> note(@RequestHeader(value = "X-Flux-Key", required = false) String key,
                                       @RequestBody Map<String, String> body) {
        if (!shortcuts.isValidKey(key)) return ResponseEntity.status(401).body(Map.of("message", "Chave do atalho inválida."));
        try {
            return ResponseEntity.ok(shortcuts.registerNote(body));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("message", "Não consegui registrar: " + e.getMessage() + "."));
        }
    }

    /** Desfaz o último registro se a IA entendeu errado (a chave do atalho basta). */
    @PostMapping("/undo")
    public ResponseEntity<Object> undo(@RequestHeader(value = "X-Flux-Key", required = false) String key,
                                       @RequestBody Map<String, String> body) {
        if (!shortcuts.isValidKey(key)) return ResponseEntity.status(401).body(Map.of("message", "Chave do atalho inválida."));
        try {
            return ResponseEntity.ok(shortcuts.undo(Long.parseLong(body.getOrDefault("id", "").trim())));
        } catch (NumberFormatException e) {
            return ResponseEntity.badRequest().body(Map.of("message", "id inválido"));
        }
    }

    // ---- gerenciamento da chave (login normal) ----

    @GetMapping("/key/status")
    public Map<String, Object> status() {
        return Map.of("ativa", shortcuts.hasKey(), "recentes", shortcuts.recent());
    }

    @PostMapping("/key")
    public Map<String, Object> create() {
        return Map.of("key", shortcuts.createKey());
    }

    @DeleteMapping("/key")
    public Map<String, Object> revoke() {
        shortcuts.revokeKey();
        return Map.of("ok", true);
    }
}
