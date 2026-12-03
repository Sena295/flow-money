package com.pctheone.money_flow.services;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.telegram.telegrambots.meta.api.objects.Update;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/**
 * Local development transport for Telegram. It lets the bot work against the
 * local Docker backend without exposing port 8080 to the internet.
 *
 * Recupera-se sozinho: em conflito (HTTP 409, outro programa usando o mesmo bot)
 * espera cada vez mais entre as tentativas e volta a funcionar assim que o outro
 * parar; com token inválido (HTTP 401/404) para e explica o motivo.
 */
@Component
public class TelegramPollingService {

    private static final Logger log = LoggerFactory.getLogger(TelegramPollingService.class);
    private static final long MIN_RETRY_MS = 3_000;
    private static final long MAX_RETRY_MS = 60_000;

    private final TelegramBotServices telegramBotServices;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(15))
            .build();

    @Value("${telegram.bot-token}")
    private String botToken;

    @Value("${telegram.local-polling-enabled:false}")
    private boolean enabled;

    private volatile boolean running;
    private volatile String status = "desativado";
    private volatile String cachedUsername;
    private Thread pollingThread;
    private long nextOffset;

    public TelegramPollingService(TelegramBotServices telegramBotServices) {
        this.telegramBotServices = telegramBotServices;
    }

    @PostConstruct
    void start() {
        if (!enabled) {
            status = "desativado (TELEGRAM_LOCAL_POLLING_ENABLED=false)";
            return;
        }
        if (botToken == null || botToken.isBlank()) {
            status = "desativado (TELEGRAM_BOT_TOKEN vazio no .env)";
            log.warn("Telegram desativado: TELEGRAM_BOT_TOKEN está vazio no .env.");
            return;
        }

        running = true;
        status = "conectando";
        pollingThread = new Thread(this::poll, "telegram-local-poller");
        pollingThread.setDaemon(true);
        pollingThread.start();
        log.info("Telegram local polling enabled.");
    }

    @PreDestroy
    void stop() {
        running = false;
        if (pollingThread != null) {
            pollingThread.interrupt();
        }
    }

    /** Estado legível do bot, mostrado em Configurações. */
    public String status() {
        return status;
    }

    /** @username do bot (via getMe), ou null se o token não responder. */
    public String botUsername() {
        if (cachedUsername != null) return cachedUsername;
        if (botToken == null || botToken.isBlank()) return null;
        try {
            HttpRequest request = HttpRequest.newBuilder(apiUri("getMe", ""))
                    .timeout(Duration.ofSeconds(8)).GET().build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) return null;
            JsonNode username = objectMapper.readTree(response.body()).path("result").path("username");
            if (username.isMissingNode() || username.isNull()) return null;
            cachedUsername = username.asString();
            return cachedUsername;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception ex) {
            return null;
        }
    }

    private void poll() {
        try {
            // Telegram does not allow getUpdates while a webhook is configured.
            deleteWebhookWithoutDroppingMessages();
        } catch (Exception ex) {
            log.warn("Could not switch Telegram to local polling: {}", ex.getMessage());
        }

        long retryMs = MIN_RETRY_MS;
        int conflicts = 0;
        while (running) {
            try {
                String query = "timeout=20&allowed_updates=%5B%22message%22%2C%22callback_query%22%5D";
                if (nextOffset > 0) {
                    query += "&offset=" + nextOffset;
                }

                HttpRequest request = HttpRequest.newBuilder(apiUri("getUpdates", query))
                        .timeout(Duration.ofSeconds(30))
                        .GET()
                        .build();
                HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
                int code = response.statusCode();

                if (code == 401 || code == 404) {
                    status = "token inválido: confira TELEGRAM_BOT_TOKEN no .env";
                    log.error("Telegram recusou o token (HTTP {}). Atualize TELEGRAM_BOT_TOKEN no .env e recrie o backend.", code);
                    return;
                }
                if (code == 409) {
                    conflicts++;
                    status = "conflito: outro programa está usando este mesmo bot";
                    // Evita encher o log: avisa na 1ª vez e depois a cada 10 tentativas.
                    if (conflicts == 1 || conflicts % 10 == 0) {
                        log.warn("Telegram HTTP 409: outro programa está lendo as mensagens deste bot (tentativa {}). Pare a outra instância ou gere um token novo no BotFather. Nova tentativa em {}s.", conflicts, retryMs / 1000);
                    }
                    sleep(retryMs);
                    retryMs = Math.min(MAX_RETRY_MS, retryMs * 2);
                    continue;
                }
                if (code != 200) {
                    status = "erro HTTP " + code + " do Telegram";
                    log.warn("Telegram polling returned HTTP {}", code);
                    sleep(retryMs);
                    retryMs = Math.min(MAX_RETRY_MS, retryMs * 2);
                    continue;
                }

                if (conflicts > 0) {
                    log.info("Telegram: conflito resolvido, o bot voltou a receber mensagens.");
                }
                conflicts = 0;
                retryMs = MIN_RETRY_MS;
                status = "ativo";

                JsonNode root = objectMapper.readTree(response.body());
                JsonNode updates = root.get("result");
                if (updates == null || !updates.isArray()) {
                    continue;
                }

                for (JsonNode updateNode : updates) {
                    JsonNode updateId = updateNode.get("update_id");
                    if (updateId != null) {
                        nextOffset = updateId.asLong() + 1;
                    }
                    try {
                        telegramBotServices.telegramRouter(objectMapper.readValue(updateNode.toString(), Update.class));
                    } catch (Exception ex) {
                        // Uma mensagem com problema não pode derrubar o bot nem repetir para sempre.
                        log.error("Falha ao processar uma mensagem do Telegram; seguindo para a próxima.", ex);
                    }
                }
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                return;
            } catch (Exception ex) {
                if (running) {
                    status = "sem conexão com o Telegram";
                    log.warn("Telegram local polling failed: {}", ex.getMessage());
                    sleep(retryMs);
                    retryMs = Math.min(MAX_RETRY_MS, retryMs * 2);
                }
            }
        }
    }

    private void deleteWebhookWithoutDroppingMessages() throws Exception {
        HttpRequest request = HttpRequest.newBuilder(apiUri("deleteWebhook", "drop_pending_updates=false"))
                .timeout(Duration.ofSeconds(20))
                .GET()
                .build();
        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200 || !response.body().contains("\"ok\":true")) {
            throw new IllegalStateException("Telegram rejected deleteWebhook: HTTP " + response.statusCode());
        }
        log.info("Telegram webhook removed; local polling is active.");
    }

    private URI apiUri(String method, String query) {
        return URI.create("https://api.telegram.org/bot" + botToken + "/" + method + (query.isEmpty() ? "" : "?" + query));
    }

    private void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
    }
}
