package com.pctheone.money_flow.services;

import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Histórico das conversas do assistente no site: cada conversa tem um número; as mensagens ficam no banco e sobrevivem a reinícios. */
@Service
public class ChatHistoryService {

    @Autowired
    JdbcTemplate jdbc;

    @PostConstruct
    void init() {
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS chat_message (
                    id BIGSERIAL PRIMARY KEY,
                    conversation BIGINT NOT NULL,
                    role VARCHAR(10) NOT NULL,
                    content TEXT NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now())""");
        jdbc.execute("CREATE INDEX IF NOT EXISTS chat_message_conv_idx ON chat_message (conversation, id)");
    }

    /** Número de uma conversa nova. */
    public long newConversation() {
        Long max = jdbc.queryForObject("SELECT COALESCE(MAX(conversation), 0) FROM chat_message", Long.class);
        return (max == null ? 0 : max) + 1;
    }

    public void add(long conversation, String role, String content) {
        jdbc.update("INSERT INTO chat_message (conversation, role, content) VALUES (?, ?, ?)", conversation, role, content);
    }

    /** Conversas recentes, da mais nova para a mais antiga, com o primeiro pergunta como título. */
    public List<Map<String, Object>> conversations() {
        return jdbc.queryForList("""
                SELECT conversation AS id,
                       (SELECT content FROM chat_message f WHERE f.conversation = m.conversation AND f.role = 'user' ORDER BY f.id LIMIT 1) AS titulo,
                       MAX(created_at) AS atualizada, COUNT(*) AS mensagens
                FROM chat_message m GROUP BY conversation ORDER BY MAX(created_at) DESC LIMIT 60""")
                .stream().map(m -> (Map<String, Object>) new LinkedHashMap<>(m)).toList();
    }

    public List<Map<String, Object>> messages(long conversation) {
        return jdbc.queryForList("SELECT role, content AS text, created_at AS em FROM chat_message WHERE conversation = ? ORDER BY id", conversation)
                .stream().map(m -> (Map<String, Object>) new LinkedHashMap<>(m)).toList();
    }

    public void delete(long conversation) {
        jdbc.update("DELETE FROM chat_message WHERE conversation = ?", conversation);
    }
}
