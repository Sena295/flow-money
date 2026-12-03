package com.pctheone.money_flow.services;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/** CAPTCHA do login (Cloudflare Turnstile): só vale quando TURNSTILE_SECRET e TURNSTILE_SITE_KEY estão no .env. */
@Service
public class TurnstileService {

    private static final Logger log = LoggerFactory.getLogger(TurnstileService.class);

    @Value("${turnstile.secret:}")
    private String secret;

    @Value("${turnstile.site-key:}")
    private String siteKey;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    public boolean isConfigured() {
        return secret != null && !secret.isBlank() && siteKey != null && !siteKey.isBlank();
    }

    public String siteKey() {
        return siteKey;
    }

    /** Confere o token com a Cloudflare. Sem token ou com erro de rede, vale como reprovado. */
    public boolean verify(String token, String ip) {
        if (token == null || token.isBlank() || token.length() > 4096) return false;
        try {
            String form = "secret=" + URLEncoder.encode(secret, StandardCharsets.UTF_8)
                    + "&response=" + URLEncoder.encode(token, StandardCharsets.UTF_8)
                    + "&remoteip=" + URLEncoder.encode(ip, StandardCharsets.UTF_8);
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create("https://challenges.cloudflare.com/turnstile/v0/siteverify"))
                    .timeout(Duration.ofSeconds(8))
                    .header("Content-Type", "application/x-www-form-urlencoded")
                    .POST(HttpRequest.BodyPublishers.ofString(form))
                    .build();
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            return new ObjectMapper().readTree(response.body()).path("success").asBoolean(false);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (Exception e) {
            log.warn("Turnstile indisponível: {}", e.getMessage());
            return false;
        }
    }
}
