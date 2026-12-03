package com.pctheone.money_flow.controllers;

import com.pctheone.money_flow.services.TelegramBotServices;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.telegram.telegrambots.meta.api.objects.Update;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;


@RestController
@RequestMapping("/api/integration")
public class TelegramWebhookController {

    private static final Logger log = LoggerFactory.getLogger(TelegramWebhookController.class);

    @Autowired
    TelegramBotServices telegramBotServices;

    @Value("${telegram.webhook-secret}")
    String telegramSecret;

    @PostMapping("/telegram-webhook")
    public ResponseEntity<Void> expenseFromTelegram(@RequestBody String payload, @RequestHeader(value = "X-Telegram-Bot-Api-Secret-Token") String xTelegramBotApiSecretToken){
        // Webhook só vale com segredo próprio; o padrão "nao-usado" (modo polling) nunca autentica.
        if (telegramSecret == null || telegramSecret.isBlank() || "nao-usado".equals(telegramSecret)
                || !xTelegramBotApiSecretToken.equals(telegramSecret)){
            log.info("Forbidden message.");
            return ResponseEntity.ok().build();
        }

        try {
            ObjectMapper mapper = new ObjectMapper();
            JsonNode json = mapper.readTree(payload);
            JsonNode callback = json.get("callback_query");
            if (callback != null && !callback.isNull()) {
                String callbackId = callback.get("id").asString();
                String data = callback.get("data").asString();
                Long chatId = callback.get("message").get("chat").get("id").asLong();
                telegramBotServices.handleCallback(callbackId, data, chatId);
            } else {
                telegramBotServices.telegramRouter(mapper.readValue(payload, Update.class));
            }
        } catch (Exception ex) {
            log.error("Telegram webhook payload could not be processed", ex);
        }
        return ResponseEntity.ok().build();
    }
}
