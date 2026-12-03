package com.pctheone.money_flow.entities;

import jakarta.persistence.*;
import lombok.AllArgsConstructor;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.LocalDateTime;

@Entity
@Getter
@AllArgsConstructor
@NoArgsConstructor
@Table(name = "owner")
public class OwnerEntity {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "owner_id")
    private Integer ownerId;

    @Column(nullable = false)
    private String name;

    @Column(nullable = false)
    private String email;

    @Column(name = "telegram_chat_id")
    private Long telegramChatId;

    @Column(name = "password_hash", columnDefinition = "CHAR(60)", nullable = false)
    @JdbcTypeCode(SqlTypes.CHAR)
    private String passwordHash;

    @Column(name = "invite_expiration")
    private LocalDateTime inviteExpireDate;

    @Column(name = "password_reset_code_hash", length = 64)
    private String passwordResetCodeHash;

    @Column(name = "password_reset_expiration")
    private LocalDateTime passwordResetExpiration;

    /** Compatibilidade com os testes e integrações da primeira versão. */
    public OwnerEntity(Integer ownerId, String name, String email, Long telegramChatId, String passwordHash) {
        this(ownerId, name, email, telegramChatId, passwordHash, null, null, null);
    }

    public OwnerEntity(Integer ownerId, String name, String email, Long telegramChatId, String passwordHash,
                       LocalDateTime inviteExpireDate) {
        this(ownerId, name, email, telegramChatId, passwordHash, inviteExpireDate, null, null);
    }

    public void setPasswordHash(String passwordHash) {
        this.passwordHash = passwordHash;
    }

    public void setTelegramChatId(Long telegramChatId) {
        this.telegramChatId = telegramChatId;
    }

    public void setPasswordReset(String codeHash, LocalDateTime expiration) {
        this.passwordResetCodeHash = codeHash;
        this.passwordResetExpiration = expiration;
    }

    public void clearPasswordReset() {
        this.passwordResetCodeHash = null;
        this.passwordResetExpiration = null;
    }
}
