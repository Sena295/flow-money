package com.pctheone.money_flow.security;

import com.pctheone.money_flow.services.CacheService;
import com.pctheone.money_flow.services.SecurityAlertService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.net.InetAddress;
import java.time.Duration;

/**
 * Escudo da aplicação (detecção e bloqueio de intrusos): conta requisições e respostas de erro por IP e bane por um tempo
 * quem faz inundação ou varredura. Vale por trás do nginx e da Cloudflare; IPs locais/da rede interna nunca são banidos.
 */
@Component
public class ShieldFilter extends OncePerRequestFilter {

    private static final int MAX_REQUESTS_PER_MINUTE = 600;
    private static final int MAX_STRIKES_PER_10_MIN = 40;

    @Autowired
    CacheService cache;

    @Autowired
    SecurityAlertService alerts;

    static boolean isInternal(String ip) {
        try {
            InetAddress a = InetAddress.getByName(ip);
            if (a.isLoopbackAddress() || a.isAnyLocalAddress() || a.isSiteLocalAddress() || a.isLinkLocalAddress()) return true;
            byte[] b = a.getAddress();
            return b.length == 16 && (b[0] & 0xFE) == 0xFC; // IPv6 privado (fc00::/7)
        } catch (Exception e) {
            return false;
        }
    }

    private void ban(String ip, Duration time, String reason) {
        cache.put("ban:" + ip, reason, time);
        alerts.alert("ip_bloqueado", ip, "IP bloqueado por " + time.toMinutes() + " min: " + reason);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String ip = AttemptLimiter.clientIp(request);
        if (isInternal(ip)) {
            chain.doFilter(request, response);
            return;
        }
        if (cache.exists("ban:" + ip)) {
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setHeader("Retry-After", "900");
            return;
        }
        long minute = System.currentTimeMillis() / 60_000;
        if (cache.increment("rq:" + ip + ":" + minute, Duration.ofMinutes(2)) > MAX_REQUESTS_PER_MINUTE) {
            ban(ip, Duration.ofMinutes(15), "excesso de requisições (inundação)");
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            return;
        }
        chain.doFilter(request, response);
        int status = response.getStatus();
        if (status == 400 || status == 401 || status == 403 || status == 404 || status == 405 || status == 429) {
            if (cache.increment("st:" + ip, Duration.ofMinutes(10)) >= MAX_STRIKES_PER_10_MIN) {
                cache.delete("st:" + ip);
                ban(ip, Duration.ofHours(1), "muitas respostas de erro seguidas (varredura/força bruta)");
            }
        }
    }
}
