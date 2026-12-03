package com.pctheone.money_flow.services;

import com.pctheone.money_flow.utils.MoneyFormat;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Mover dinheiro entre contas do próprio dono: não é gasto nem renda. Grava duas pernas TRANSFER (saiu de uma, entrou na outra),
 * ajusta os dois saldos e desfaz as duas juntas.
 */
@Service
public class TransferService {

    public static final String SOURCE = "transferencia";
    private static final String CATEGORY = "Transferência própria";

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    CacheService cache;

    @Transactional
    public Map<String, Object> move(int fromId, int toId, String rawAmount, LocalDate date, String note) {
        if (fromId == toId) throw new IllegalArgumentException("Escolha contas diferentes.");
        BigDecimal amount;
        try {
            amount = new BigDecimal(MoneyFormat.format(rawAmount == null ? "" : rawAmount.replaceAll("[^0-9,.]", ""))).abs();
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Valor inválido.");
        }
        if (amount.signum() <= 0 || amount.compareTo(new BigDecimal("10000000")) > 0) throw new IllegalArgumentException("Valor inválido.");
        if (date == null) date = LocalDate.now(InsightsService.ZONE);

        String from = accountName(fromId);
        String to = accountName(toId);
        Integer categoryId = jdbc.queryForObject("SELECT category_id FROM category WHERE description = ?", Integer.class, CATEGORY);
        String tag = "xfer-" + UUID.randomUUID().toString().replace("-", "");
        String suffix = note == null || note.isBlank() ? "" : " — " + note.trim();

        Integer outId = insertLeg(fromId, categoryId, "Transferência enviada para conta própria (" + to + ")" + suffix, date, amount, tag + "-o");
        insertLeg(toId, categoryId, "Transferência recebida de conta própria (" + from + ")" + suffix, date, amount, tag + "-i");
        jdbc.update("UPDATE account SET balance = balance - ? WHERE account_id = ?", amount, fromId);
        jdbc.update("UPDATE account SET balance = balance + ? WHERE account_id = ?", amount, toId);
        cache.delete("radar");

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("id", outId);
        out.put("valor", amount);
        out.put("de", from);
        out.put("para", to);
        out.put("saldo_de", jdbc.queryForObject("SELECT balance FROM account WHERE account_id = ?", BigDecimal.class, fromId));
        out.put("saldo_para", jdbc.queryForObject("SELECT balance FROM account WHERE account_id = ?", BigDecimal.class, toId));
        out.put("mensagem", String.format(java.util.Locale.forLanguageTag("pt-BR"), "Movido R$ %,.2f de %s para %s", amount, from, to));
        return out;
    }

    /** Apaga as duas pernas de uma transferência feita por aqui e devolve os saldos. Falso se o id não for de uma. */
    @Transactional
    public boolean undo(int id) {
        List<Map<String, Object>> row = jdbc.queryForList(
                "SELECT trim(import_key) AS k FROM transactions WHERE transactions_id = ? AND import_source = ?", id, SOURCE);
        if (row.isEmpty()) return false;
        String key = String.valueOf(row.get(0).get("k"));
        String prefix = key.substring(0, key.lastIndexOf('-'));
        List<Map<String, Object>> legs = jdbc.queryForList(
                "SELECT transactions_id, account_id, amount, trim(import_key) AS k FROM transactions WHERE import_source = ? AND trim(import_key) LIKE ?",
                SOURCE, prefix + "-%");
        for (Map<String, Object> leg : legs) {
            boolean out = String.valueOf(leg.get("k")).endsWith("-o");
            jdbc.update("UPDATE account SET balance = balance " + (out ? "+" : "-") + " ? WHERE account_id = ?", leg.get("amount"), leg.get("account_id"));
            jdbc.update("DELETE FROM transactions WHERE transactions_id = ?", leg.get("transactions_id"));
        }
        cache.delete("radar");
        return true;
    }

    private Integer insertLeg(int accountId, Integer categoryId, String description, LocalDate date, BigDecimal amount, String key) {
        return jdbc.queryForObject("""
                INSERT INTO transactions (owner_id, account_id, category_id, description, timestamp, amount, operation_type, import_source, import_key)
                VALUES (1, ?, ?, ?, ?, ?, 'TRANSFER'::operation, ?, ?) RETURNING transactions_id""",
                Integer.class, accountId, categoryId, description.length() > 250 ? description.substring(0, 250) : description, date, amount, SOURCE, key);
    }

    private String accountName(int id) {
        List<String> n = jdbc.queryForList("SELECT description FROM account WHERE account_id = ?", String.class, id);
        if (n.isEmpty()) throw new IllegalArgumentException("Conta não encontrada.");
        return n.get(0);
    }
}
