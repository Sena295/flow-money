package com.pctheone.money_flow.controllers;

import com.pctheone.money_flow.dto.LoginRequestDTO;
import com.pctheone.money_flow.dto.LoginResponseDTO;
import com.pctheone.money_flow.dto.RegisterRequestDTO;
import com.pctheone.money_flow.dto.ForgotPasswordRequestDTO;
import com.pctheone.money_flow.dto.ResetPasswordRequestDTO;
import com.pctheone.money_flow.exceptions.InvalidCredentialsException;
import com.pctheone.money_flow.services.AuthService;
import com.pctheone.money_flow.services.OwnerService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import com.pctheone.money_flow.security.AttemptLimiter;
import jakarta.servlet.http.HttpServletRequest;


@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private static final Logger log = LoggerFactory.getLogger(AuthController.class);

    @Autowired
    AuthService authService;

    @Autowired
    OwnerService ownerService;

    @Autowired
    AttemptLimiter limiter;

    @Autowired
    com.pctheone.money_flow.services.TelegramBotServices telegramBotServices;

    @Autowired
    com.pctheone.money_flow.services.TurnstileService turnstile;

    /** Dados públicos do login: se há CAPTCHA e qual a chave do site (a chave do site é pública por natureza). */
    @org.springframework.web.bind.annotation.GetMapping("/config")
    public Map<String, Object> config() {
        return Map.of("captcha", turnstile.isConfigured(), "siteKey", turnstile.isConfigured() ? turnstile.siteKey() : "");
    }

    @PostMapping("/login")
    public ResponseEntity<Object> login (@RequestBody LoginRequestDTO loginRequestDTO, HttpServletRequest http){
        log.info("Login requested.");
        String ip = AttemptLimiter.clientIp(http);
        String email = loginRequestDTO.getEmail();
        if (limiter.isBlocked("login", ip, email)) {
            return ResponseEntity.status(429).body(Map.of("message", "Muitas tentativas. Aguarde 15 minutos."));
        }
        // Depois de 3 erros seguidos, exige o CAPTCHA (se configurado): robô de senha trava aqui.
        if (turnstile.isConfigured() && limiter.failures("login", ip) >= 3
                && !turnstile.verify(loginRequestDTO.getCaptchaToken(), ip)) {
            return ResponseEntity.status(403).body(Map.of("message", "captcha_required"));
        }
        java.util.Optional<Integer> authenticated = authService.authenticate(email, loginRequestDTO.getPassword());
        if (authenticated.isEmpty()) {
            limiter.recordFailure("login", ip, email);
            return ResponseEntity.status(401).body(Map.of("message", "Email ou senha inválidos."));
        }
        limiter.clear("login", ip, email);
        return ResponseEntity.ok(new LoginResponseDTO(authService.generateToken(authenticated.get())));
    }

    @PostMapping("/register")
    public ResponseEntity<LoginResponseDTO> register (@RequestBody RegisterRequestDTO registerRequestDTO){
        log.info("Register requested.");
        Integer ownerId = ownerService.registerOwner(registerRequestDTO.getName(), registerRequestDTO.getEmail(), registerRequestDTO.getPassword()).orElseThrow(() -> new InvalidCredentialsException("Invalid credentials"));
        String token = authService.generateToken(ownerId);
        return ResponseEntity.ok(new LoginResponseDTO(token));
    }

    @PostMapping("/forgot-password")
    public ResponseEntity<Map<String, String>> forgotPassword(@RequestBody ForgotPasswordRequestDTO request) {
        authService.issuePasswordReset(request.getEmail()).ifPresent(reset ->
                telegramBotServices.sendPasswordResetCode(reset.telegramChatId(), reset.code()));
        // Always return the same response so the endpoint does not reveal whether an email exists.
        return ResponseEntity.ok(Map.of("message", "Se a conta estiver vinculada ao Telegram, o código será enviado por lá."));
    }

    @PostMapping("/reset-password")
    public ResponseEntity<Map<String, String>> resetPassword(@RequestBody ResetPasswordRequestDTO request, HttpServletRequest http) {
        String ip = AttemptLimiter.clientIp(http);
        if (limiter.isBlocked("reset", ip, request.getEmail())) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.TOO_MANY_REQUESTS, "Muitas tentativas. Aguarde 15 minutos.");
        }
        boolean updated = authService.resetPassword(request.getEmail(), request.getCode(), request.getNewPassword());
        if (!updated) {
            limiter.recordFailure("reset", ip, request.getEmail());
            return ResponseEntity.badRequest().body(Map.of("message", "Código inválido ou expirado. Solicite um novo código."));
        }
        return ResponseEntity.ok(Map.of("message", "Senha atualizada. Você já pode entrar no Flux."));
    }
}
