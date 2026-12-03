package com.pctheone.money_flow.services;

import com.pctheone.money_flow.entities.OwnerEntity;
import com.pctheone.money_flow.repositories.OwnerRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedDeque;

/** Registro de eventos de segurança (bloqueios, varreduras) e aviso no Telegram, sem repetir alerta por IP. */
@Service
public class SecurityAlertService {

    private static final Logger log = LoggerFactory.getLogger(SecurityAlertService.class);
    private static final int MAX_EVENTS = 100;

    @Autowired
    CacheService cache;

    @Autowired
    OwnerRepository ownerRepository;

    @Autowired
    @Lazy
    TelegramBotServices telegram;

    private final ConcurrentLinkedDeque<Map<String, String>> events = new ConcurrentLinkedDeque<>();

    /** Guarda o evento no histórico (aba Segurança) sem avisar. */
    public void record(String type, String ip, String detail) {
        Map<String, String> e = new LinkedHashMap<>();
        e.put("quando", Instant.now().toString());
        e.put("tipo", type);
        e.put("ip", ip);
        e.put("detalhe", detail);
        events.addFirst(e);
        while (events.size() > MAX_EVENTS) events.pollLast();
        log.warn("SEGURANCA {} ip={} {}", type, ip, detail);
    }

    /** Registra e avisa no Telegram (no máximo 1 aviso por IP a cada 30 min e 10 por hora no total). */
    public void alert(String type, String ip, String detail) {
        record(type, ip, detail);
        try {
            if (cache.increment("secalert:ip:" + ip, Duration.ofMinutes(30)) > 1) return;
            if (cache.increment("secalert:hour", Duration.ofHours(1)) > 10) return;
            Long chat = ownerRepository.findById(1).map(OwnerEntity::getTelegramChatId).orElse(null);
            if (chat != null) telegram.sendReply(chat, "🛡️ Segurança do Flux\n" + detail + "\nIP: " + ip);
        } catch (RuntimeException ex) {
            log.warn("Não foi possível avisar no Telegram: {}", ex.getMessage());
        }
    }

    public List<Map<String, String>> recent() {
        return new ArrayList<>(events);
    }
}
