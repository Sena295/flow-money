package com.pctheone.money_flow.controllers;

import com.pctheone.money_flow.entities.OwnerEntity;
import com.pctheone.money_flow.repositories.OwnerRepository;
import com.pctheone.money_flow.services.AuthService;
import com.pctheone.money_flow.services.TelegramPollingService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/** Dados da conta logada e troca de senha (tela Configurações). */
@RestController
@RequestMapping("/api/profile")
public class ProfileController {

    @Autowired
    OwnerRepository ownerRepository;

    @Autowired
    AuthService authService;

    @Autowired
    TelegramPollingService telegramPollingService;

    @GetMapping
    public ResponseEntity<Map<String, Object>> profile() {
        return currentOwner()
                .map(owner -> {
                    Map<String, Object> body = new LinkedHashMap<>();
                    body.put("name", owner.getName());
                    body.put("email", owner.getEmail());
                    body.put("telegramLinked", owner.getTelegramChatId() != null);
                    body.put("telegramBot", telegramPollingService.botUsername());
                    body.put("telegramStatus", telegramPollingService.status());
                    return ResponseEntity.ok(body);
                })
                .orElseGet(() -> ResponseEntity.status(401).build());
    }

    @PostMapping("/password")
    public ResponseEntity<Map<String, String>> changePassword(@RequestBody Map<String, String> request) {
        Integer ownerId = currentOwnerId();
        if (ownerId == null) return ResponseEntity.status(401).build();
        String result = authService.changePassword(ownerId, request.get("currentPassword"), request.get("newPassword"));
        if (result != null) return ResponseEntity.badRequest().body(Map.of("message", result));
        return ResponseEntity.ok(Map.of("message", "Senha atualizada."));
    }

    private java.util.Optional<OwnerEntity> currentOwner() {
        Integer ownerId = currentOwnerId();
        return ownerId == null ? java.util.Optional.empty() : ownerRepository.findById(ownerId);
    }

    private Integer currentOwnerId() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        return auth != null && auth.getPrincipal() instanceof Integer id ? id : null;
    }
}
