package com.pctheone.money_flow.controllers;

import com.pctheone.money_flow.services.CacheService;
import com.pctheone.money_flow.services.SecurityAlertService;
import com.pctheone.money_flow.services.TurnstileService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Painel de segurança (Configurações): eventos recentes e quais proteções estão ativas no servidor. */
@RestController
@RequestMapping("/api/security")
public class SecurityController {

    @Autowired
    SecurityAlertService alerts;

    @Autowired
    TurnstileService turnstile;

    @Autowired
    CacheService cache;

    @GetMapping("/events")
    public Map<String, Object> events() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("eventos", alerts.recent());
        out.put("captcha_ativo", turnstile.isConfigured());
        out.put("redis_ativo", cache.redisUp());
        return out;
    }
}
