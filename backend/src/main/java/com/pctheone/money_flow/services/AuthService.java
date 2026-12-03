package com.pctheone.money_flow.services;

import com.pctheone.money_flow.entities.OwnerEntity;
import com.pctheone.money_flow.repositories.OwnerRepository;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.time.LocalDateTime;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.Optional;
import java.util.UUID;

@Service
public class AuthService {

    @Value("${jwt.secret}")
    String jwtSecret;

    @Value("${jwt.expiration}")
    long jwtExpiration;

    PasswordEncoder passwordEncoder;

    OwnerRepository ownerRepository;

    private final SecureRandom secureRandom = new SecureRandom();

    public AuthService(PasswordEncoder passwordEncoder, OwnerRepository ownerRepository) {
        this.passwordEncoder = passwordEncoder;
        this.ownerRepository = ownerRepository;
    }

    public String encodePassword(String pass){
        return passwordEncoder.encode(pass);
    }

    public Optional<Integer> authenticate(String email, String pass){
        Optional<OwnerEntity> owner = ownerRepository.findByEmail(email);
        Optional<OwnerEntity> ownerValidated = owner.filter(ownerEntity -> passwordEncoder.matches(pass, ownerEntity.getPasswordHash()));
        return ownerValidated.map(OwnerEntity::getOwnerId);
    }

    /** Creates a short-lived code and stores only its hash. */
    public Optional<PasswordResetRequest> issuePasswordReset(String email) {
        if (email == null || email.isBlank()) return Optional.empty();
        Optional<OwnerEntity> ownerOptional = ownerRepository.findByEmail(email.trim().toLowerCase());
        if (ownerOptional.isEmpty() || ownerOptional.get().getTelegramChatId() == null) return Optional.empty();

        OwnerEntity owner = ownerOptional.get();
        String code = String.format("%06d", secureRandom.nextInt(1_000_000));
        owner.setPasswordReset(hashResetCode(code), LocalDateTime.now().plusMinutes(15));
        ownerRepository.save(owner);
        return Optional.of(new PasswordResetRequest(owner.getTelegramChatId(), code));
    }

    public boolean resetPassword(String email, String code, String newPassword) {
        if (email == null || code == null || newPassword == null || newPassword.length() < 8) return false;
        Optional<OwnerEntity> ownerOptional = ownerRepository.findByEmail(email.trim().toLowerCase());
        if (ownerOptional.isEmpty()) return false;
        OwnerEntity owner = ownerOptional.get();
        if (owner.getPasswordResetCodeHash() == null || owner.getPasswordResetExpiration() == null
                || owner.getPasswordResetExpiration().isBefore(LocalDateTime.now())) return false;
        byte[] expected = owner.getPasswordResetCodeHash().getBytes(StandardCharsets.UTF_8);
        byte[] received = hashResetCode(code.trim()).getBytes(StandardCharsets.UTF_8);
        if (!MessageDigest.isEqual(expected, received)) return false;
        owner.setPasswordHash(passwordEncoder.encode(newPassword));
        owner.clearPasswordReset();
        ownerRepository.save(owner);
        return true;
    }

    /** Troca a senha de quem já está logado. Devolve a mensagem de erro, ou null se deu certo. */
    public String changePassword(Integer ownerId, String currentPassword, String newPassword) {
        if (currentPassword == null || newPassword == null) return "Informe a senha atual e a nova.";
        if (newPassword.length() < 8) return "A nova senha precisa ter pelo menos 8 caracteres.";
        Optional<OwnerEntity> ownerOptional = ownerRepository.findById(ownerId);
        if (ownerOptional.isEmpty()) return "Conta não encontrada.";
        OwnerEntity owner = ownerOptional.get();
        if (!passwordEncoder.matches(currentPassword, owner.getPasswordHash())) return "A senha atual está incorreta.";
        owner.setPasswordHash(passwordEncoder.encode(newPassword));
        ownerRepository.save(owner);
        return null;
    }

    /** Falha logo na subida, com mensagem clara, se o segredo do JWT estiver vazio ou fraco. */
    @jakarta.annotation.PostConstruct
    void validateJwtSecret() {
        byte[] key;
        try {
            key = Decoders.BASE64.decode(jwtSecret == null ? "" : jwtSecret);
        } catch (RuntimeException ex) {
            throw new IllegalStateException("JWT_SECRET no .env precisa ser Base64 válido (ex.: 48 bytes aleatórios em Base64).", ex);
        }
        if (key.length < 32) {
            throw new IllegalStateException("JWT_SECRET no .env está vazio ou curto demais: use pelo menos 32 bytes em Base64.");
        }
    }

    private String hashResetCode(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(64);
            for (byte b : digest) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 indisponível", e);
        }
    }

    public record PasswordResetRequest(Long telegramChatId, String code) {}

    public Optional<Integer> register(String name, String email, String pass){
        OwnerEntity owner = ownerRepository.save(new OwnerEntity(null, name, email, null, this.encodePassword(pass), null));
        return Optional.of(owner.getOwnerId());
    }

    public String generateToken(Integer ownerId){

        byte[] byteKey = Decoders.BASE64.decode(jwtSecret);
        Date date = new Date();
        String token = Jwts.builder()
                .subject(ownerId.toString())
                .issuedAt(date)
                .expiration(new Date(date.getTime() + jwtExpiration))
                .signWith(Keys.hmacShaKeyFor(byteKey))
                .compact();

        return token;

    }

    public Optional<Integer> validateToken(String token){
        try {
            SecretKey key = Keys.hmacShaKeyFor(Decoders.BASE64.decode(this.jwtSecret));
            Claims claims = Jwts.parser()
                    .verifyWith(key)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();

            String subject = claims.getSubject();
            return Optional.of(Integer.valueOf(subject));
        } catch (JwtException e){
            return Optional.empty();
        }
    }
}
