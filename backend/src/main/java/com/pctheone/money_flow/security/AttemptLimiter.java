package com.pctheone.money_flow.security;

import com.pctheone.money_flow.services.CacheService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Duration;

/**
 * Trava tentativas de login / código de redefinição em excesso (força bruta), por IP e por e-mail. Os contadores ficam no
 * Redis, então sobrevivem a reinício do backend e não dá para zerar derrubando o servidor.
 */
@Component
public class AttemptLimiter {

    private static final Duration WINDOW = Duration.ofMinutes(15);
    public static final int MAX_PER_IP = 8;
    private static final int MAX_PER_KEY = 20;

    @Autowired
    CacheService cache;

    /** IP real do visitante: a Cloudflare envia CF-Connecting-IP; o nginx repassa em X-Client-IP. */
    public static String clientIp(HttpServletRequest request) {
        String ip = request.getHeader("X-Client-IP");
        if (ip == null || ip.isBlank()) ip = request.getHeader("CF-Connecting-IP");
        if (ip == null || ip.isBlank()) ip = request.getRemoteAddr();
        return ip.trim();
    }

    private static String ipKey(String scope, String ip) { return "att:" + scope + ":ip:" + ip; }
    private static String mailKey(String scope, String key) { return "att:" + scope + ":key:" + key.toLowerCase(); }

    public boolean isBlocked(String scope, String ip, String key) {
        return cache.count(ipKey(scope, ip)) >= MAX_PER_IP
                || (key != null && cache.count(mailKey(scope, key)) >= MAX_PER_KEY);
    }

    /** Falhas recentes deste IP (usado para exigir CAPTCHA antes do bloqueio total). */
    public long failures(String scope, String ip) {
        return cache.count(ipKey(scope, ip));
    }

    public void recordFailure(String scope, String ip, String key) {
        cache.increment(ipKey(scope, ip), WINDOW);
        if (key != null) cache.increment(mailKey(scope, key), WINDOW);
    }

    public void clear(String scope, String ip, String key) {
        cache.delete(ipKey(scope, ip));
        if (key != null) cache.delete(mailKey(scope, key));
    }
}
