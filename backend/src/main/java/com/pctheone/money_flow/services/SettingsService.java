package com.pctheone.money_flow.services;

import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Configurações do dono em JSON (crédito do VR, orçamentos por categoria, metas). Tabela própria criada na subida
 * se não existir, então instalações novas e antigas funcionam sem migração manual.
 */
@Service
public class SettingsService {

    private static final int OWNER = 1;
    private static final ObjectMapper MAPPER = new ObjectMapper();

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    CacheService cache;

    @PostConstruct
    void createTable() {
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS app_setting (
                    owner_id INT NOT NULL,
                    setting_key VARCHAR(64) NOT NULL,
                    setting_value TEXT NOT NULL,
                    PRIMARY KEY (owner_id, setting_key)
                )""");
    }

    private JsonNode get(String key) {
        List<String> rows = jdbc.queryForList(
                "SELECT setting_value FROM app_setting WHERE owner_id = ? AND setting_key = ?", String.class, OWNER, key);
        return rows.isEmpty() ? null : MAPPER.readTree(rows.get(0));
    }

    private void put(String key, JsonNode value) {
        cache.delete("radar");
        jdbc.update("""
                INSERT INTO app_setting (owner_id, setting_key, setting_value) VALUES (?, ?, ?)
                ON CONFLICT (owner_id, setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value""",
                OWNER, key, MAPPER.writeValueAsString(value));
    }

    /** Crédito mensal do VR informado pelo usuário; null se nunca informado. */
    public BigDecimal vrCredit() {
        JsonNode n = get("vr_credit");
        return n != null && n.isNumber() ? BigDecimal.valueOf(n.asDouble()) : null;
    }

    public void setVrCredit(BigDecimal value) {
        cache.delete("radar");
        if (value == null || value.signum() <= 0) jdbc.update("DELETE FROM app_setting WHERE owner_id = ? AND setting_key = 'vr_credit'", OWNER);
        else put("vr_credit", MAPPER.valueToTree(value));
    }

    /** Orçamento mensal por nome de categoria. */
    public Map<String, BigDecimal> budgets() {
        Map<String, BigDecimal> out = new LinkedHashMap<>();
        JsonNode n = get("budgets");
        if (n != null) n.properties().forEach(e -> out.put(e.getKey(), BigDecimal.valueOf(e.getValue().asDouble())));
        return out;
    }

    public void setBudget(String category, BigDecimal limit) {
        Map<String, BigDecimal> b = budgets();
        if (limit == null || limit.signum() <= 0) b.remove(category); else b.put(category, limit);
        put("budgets", MAPPER.valueToTree(b));
    }

    public void replaceBudgets(Map<String, BigDecimal> budgets) {
        Map<String, BigDecimal> clean = new LinkedHashMap<>();
        budgets.forEach((k, v) -> { if (k != null && !k.isBlank() && v != null && v.signum() > 0) clean.put(k.trim(), v); });
        put("budgets", MAPPER.valueToTree(clean));
    }

    /** Metas: [{id, name, target, saved, deadline?}]. */
    public ArrayNode goals() {
        JsonNode n = get("goals");
        return n != null && n.isArray() ? (ArrayNode) n : MAPPER.createArrayNode();
    }

    public void replaceGoals(JsonNode goals) {
        ArrayNode clean = MAPPER.createArrayNode();
        if (goals != null && goals.isArray()) {
            for (JsonNode g : goals) {
                String name = g.path("name").asString("").trim();
                double target = g.path("target").asDouble(0);
                if (name.isEmpty() || target <= 0) continue;
                ObjectNode o = clean.addObject();
                o.put("id", g.path("id").asString("").isBlank() ? UUID.randomUUID().toString().substring(0, 8) : g.path("id").asString());
                o.put("name", name);
                o.put("target", target);
                o.put("saved", Math.max(0, g.path("saved").asDouble(0)));
                String deadline = g.path("deadline").asString("");
                if (!deadline.isBlank()) o.put("deadline", java.time.LocalDate.parse(deadline).toString());
            }
        }
        put("goals", clean);
    }

    public Map<String, Object> all() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("vrCredit", vrCredit());
        out.put("budgets", budgets());
        out.put("goals", goals());
        return out;
    }
}
