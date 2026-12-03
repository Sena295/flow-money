package com.pctheone.money_flow.services;

import com.pctheone.money_flow.dto.AccountDTO;
import com.pctheone.money_flow.entities.OwnerEntity;
import com.pctheone.money_flow.repositories.OwnerRepository;
import com.pctheone.money_flow.utils.MoneyFormat;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.text.Normalizer;
import java.time.Duration;
import java.time.LocalDate;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Integração com o app Atalhos do iPhone (automação "Transação" da Carteira/Apple Pay): chave própria do atalho
 * (separada da senha) e registro do gasto com categoria sugerida pela IA e conta escolhida pelo cartão.
 */
@Service
public class ShortcutService {

    private static final Logger log = LoggerFactory.getLogger(ShortcutService.class);
    private static final String KEY_SETTING = "shortcut_key_hash";
    private static final SecureRandom RANDOM = new SecureRandom();

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    CacheService cache;

    @Autowired
    AccountService accountService;

    @Autowired
    CategoryService categoryService;

    @Autowired
    GeminiService gemini;

    @Autowired
    OwnerRepository ownerRepository;

    @Autowired
    @Lazy
    TelegramBotServices telegram;

    // ------------------------------------------------------------------ chave do atalho

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    public boolean hasKey() {
        return !jdbc.queryForList("SELECT 1 FROM app_setting WHERE owner_id = 1 AND setting_key = ?", KEY_SETTING).isEmpty();
    }

    /** Gera uma chave nova (a anterior deixa de valer). O texto da chave só existe nesta resposta: guardamos só o hash. */
    public String createKey() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String key = "flx_" + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        jdbc.update("""
                INSERT INTO app_setting (owner_id, setting_key, setting_value) VALUES (1, ?, ?)
                ON CONFLICT (owner_id, setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value""", KEY_SETTING, sha256(key));
        return key;
    }

    public void revokeKey() {
        jdbc.update("DELETE FROM app_setting WHERE owner_id = 1 AND setting_key = ?", KEY_SETTING);
    }

    public boolean isValidKey(String key) {
        if (key == null || key.length() < 20 || key.length() > 200) return false;
        List<String> rows = jdbc.queryForList("SELECT setting_value FROM app_setting WHERE owner_id = 1 AND setting_key = ?", String.class, KEY_SETTING);
        return !rows.isEmpty() && MessageDigest.isEqual(rows.get(0).getBytes(StandardCharsets.UTF_8), sha256(key).getBytes(StandardCharsets.UTF_8));
    }

    // ------------------------------------------------------------------ opções para os menus do atalho

    public Map<String, Object> options() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("categorias", categoryService.listAllCategories().stream().map(c -> c.getCategoryDescription()).sorted().toList());
        out.put("contas", accountService.listAllAccounts().stream().map(AccountDTO::getDescription).toList());
        return out;
    }

    // ------------------------------------------------------------------ registro do pagamento

    private static String norm(String s) {
        return Normalizer.normalize(s == null ? "" : s, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase().trim();
    }

    /** "R$ 25,90", "25.90", "BRL 1.250,00" -> 25.90. */
    static BigDecimal parseAmount(String raw) {
        String cleaned = raw == null ? "" : raw.replaceAll("[^0-9,.\\-]", "");
        if (cleaned.isBlank()) throw new IllegalArgumentException("valor ausente");
        BigDecimal v = new BigDecimal(MoneyFormat.format(cleaned)).abs();
        if (v.signum() <= 0 || v.compareTo(new BigDecimal("1000000")) > 0) throw new IllegalArgumentException("valor inválido");
        return v;
    }

    private AccountDTO pickAccount(String card, String accountName) {
        List<AccountDTO> accounts = accountService.listAllAccounts();
        for (String hint : new String[]{accountName, card}) {
            String h = norm(hint);
            if (h.isEmpty()) continue;
            for (AccountDTO a : accounts) {
                String n = norm(a.getDescription());
                if (h.equals(n) || h.contains(n) || n.contains(h)) return a;
            }
        }
        // sem pista do cartão: primeira conta que não é VR (o dinheiro do dia a dia)
        return accounts.stream().filter(a -> !InsightsService.isBenefit(a.getDescription())).findFirst().orElse(accounts.get(0));
    }

    private static final tools.jackson.databind.ObjectMapper JSON = new tools.jackson.databind.ObjectMapper();

    /** O que o Flux aprendeu antes: a última categoria usada neste estabelecimento (null se nunca visto). */
    private String lastCategoryFor(String merchant) {
        String key = merchant == null ? "" : merchant.replace("*", " ").trim();
        if (key.length() < 4) return null;
        String like = key.substring(0, Math.min(key.length(), 14)).toLowerCase() + "%";
        List<String> rows = jdbc.queryForList("""
                SELECT c.description FROM transactions t JOIN category c ON c.category_id = t.category_id
                WHERE t.operation_type = 'EXPENSE'::operation AND lower(t.description) LIKE ?
                ORDER BY t.transactions_id DESC LIMIT 1""", String.class, like);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private String matchCategory(String name, List<String> all) {
        String wanted = norm(name);
        if (wanted.isEmpty()) return null;
        for (String c : all) if (norm(c).equals(wanted)) return c;
        return null;
    }

    /** Categoria: a pedida vale; senão a que o Flux já usou nesse estabelecimento; senão a IA sugere; senão "Outros". */
    private String pickCategory(String requested, String merchant) {
        List<String> all = categoryService.listAllCategories().stream().map(c -> c.getCategoryDescription()).toList();
        String asked = matchCategory(requested, all);
        if (asked != null) return asked;
        String remembered = matchCategory(lastCategoryFor(merchant), all);
        if (remembered != null) return remembered;
        if (gemini.isConfigured() && !merchant.isBlank()) {
            try {
                String answer = gemini.generate("Escolha UMA categoria de gasto para este estabelecimento. Responda SOMENTE o nome exato da categoria, "
                        + "sem pontuação. Categorias: " + String.join(", ", all) + ". Se nenhuma servir, responda Outros.", merchant).trim();
                String c = matchCategory(answer, all);
                if (c != null) return c;
            } catch (RuntimeException e) {
                log.warn("Categoria por IA indisponível: {}", e.getMessage());
            }
        }
        String other = matchCategory("Outros", all);
        return other != null ? other : all.get(0);
    }

    /** O que a IA entendeu do contexto falado/escrito pelo dono. */
    private record Interpretation(String category, String description, String account, int split, String note, boolean income) {}

    private Interpretation interpret(String context, String merchant, BigDecimal amount, String card) {
        if (!gemini.isConfigured()) return null;
        List<String> categories = categoryService.listAllCategories().stream().map(c -> c.getCategoryDescription()).sorted().toList();
        List<String> accounts = accountService.listAllAccounts().stream().map(AccountDTO::getDescription).toList();
        String remembered = lastCategoryFor(merchant);
        String system = """
                Você interpreta o contexto que o dono do app financeiro falou ou escreveu sobre um pagamento que acabou de fazer.
                Responda SOMENTE um JSON puro, sem markdown, com estas chaves:
                {"categoria": UMA da lista ou null, "descricao": texto curto do que foi (ex.: "Almoço com a Maria") ou null,
                 "conta": nome de uma conta da lista, só se ele disse de qual conta/cartão saiu, ou null,
                 "dividido_por": inteiro maior ou igual a 1: se ele disse que dividiu/rachou entre N pessoas (contando com ele), N; senão 1,
                 "nota": observação útil que sobrou (motivo, pessoa, lugar) ou null,
                 "entrada": true se ele RECEBEU dinheiro (ganhei, recebi, pix recebido, reembolso), senão false}
                Regras: não invente; use o contexto antes de tudo (ele sabe o que comprou), o estabelecimento só como pista.
                Categorias: %s
                Contas: %s
                """.formatted(String.join(", ", categories), String.join(", ", accounts));
        String user = "Estabelecimento: " + merchant + "\nValor: R$ " + amount + "\nCartão: " + (card == null ? "" : card)
                + (remembered != null ? "\nCategoria usada antes nesse estabelecimento: " + remembered : "")
                + "\nContexto do dono: " + context;
        try {
            String raw = gemini.generate(system, user).replaceAll("(?s)^```(?:json)?\\s*|\\s*```$", "").trim();
            tools.jackson.databind.JsonNode n = JSON.readTree(raw);
            int split = Math.max(1, Math.min(20, n.path("dividido_por").asInt(1)));
            return new Interpretation(
                    matchCategory(n.path("categoria").asString(""), categories),
                    n.path("descricao").asString("").trim(),
                    n.path("conta").asString("").trim(),
                    split,
                    n.path("nota").asString("").trim(),
                    n.path("entrada").asBoolean(false));
        } catch (RuntimeException e) {
            log.warn("Interpretação do contexto falhou: {}", e.getMessage());
            return null;
        }
    }

    private tools.jackson.databind.JsonNode extractFromContext(String context) {
        if (context == null || context.isBlank() || !gemini.isConfigured()) return null;
        try {
            String raw = gemini.generate("""
                    Extraia de uma frase em português sobre um gasto. Responda SOMENTE um JSON puro:
                    {"valor": número em reais com ponto decimal (ex.: "1 real" = 1, "dois e cinquenta" = 2.5, "R$ 12,90" = 12.9) ou null se não houver valor,
                     "estabelecimento": nome do lugar/coisa comprada ou null}
                    Não invente valores.""", context).replaceAll("(?s)^```(?:json)?\\s*|\\s*```$", "").trim();
            return JSON.readTree(raw);
        } catch (RuntimeException e) {
            log.warn("Extração do valor pelo contexto falhou: {}", e.getMessage());
            return null;
        }
    }

    private BigDecimal amountFromContext(String context) {
        tools.jackson.databind.JsonNode n = extractFromContext(context);
        if (n == null || n.path("valor").isNull() || n.path("valor").isMissingNode()) return null;
        try {
            return parseAmount(n.path("valor").asString(""));
        } catch (RuntimeException e) {
            return null;
        }
    }

    private String merchantFromContext(String context) {
        tools.jackson.databind.JsonNode n = extractFromContext(context);
        return n == null ? "" : n.path("estabelecimento").asString("").trim();
    }

    @Transactional
    public Map<String, Object> registerPayment(Map<String, String> body) {
        String merchant = body.getOrDefault("merchant", "").trim();
        if (merchant.length() > 120) merchant = merchant.substring(0, 120);
        String context = body.getOrDefault("context", "").trim();
        if (context.length() > 600) context = context.substring(0, 600);
        BigDecimal total;
        try {
            total = parseAmount(body.get("amount"));
        } catch (IllegalArgumentException e) {
            // A Carteira não mandou o valor: tenta tirar da frase falada/escrita ("gastei 1 real no pastelzinho").
            total = amountFromContext(context);
            if (total == null) throw e;
            if (merchant.isBlank()) merchant = merchantFromContext(context);
        }
        String note = body.getOrDefault("note", "").trim();
        LocalDate date = LocalDate.now(InsightsService.ZONE);
        String rawDate = body.getOrDefault("date", "");
        if (rawDate.length() >= 10) {
            try {
                LocalDate d = LocalDate.parse(rawDate.substring(0, 10));
                if (!d.isAfter(date.plusDays(1)) && d.isAfter(date.minusDays(45))) date = d;
            } catch (RuntimeException ignored) {
                // data inválida: vale hoje
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        // O atalho pode disparar duas vezes seguidas: o mesmo gasto em 90 s conta uma vez só.
        String dedupe = "apay:" + sha256(norm(merchant) + "|" + total + "|" + date).substring(0, 24);
        if (cache.increment(dedupe, Duration.ofSeconds(90)) > 1) {
            out.put("ok", true);
            out.put("duplicado", true);
            out.put("mensagem", "Esse gasto já foi registrado agora há pouco.");
            return out;
        }

        Interpretation ai = context.isBlank() ? null : interpret(context, merchant, total, body.get("card"));
        if (ai != null && ai.income()) return registerNote(Map.of("context", context));
        if (!context.isBlank() && ai == null) note = (note.isBlank() ? "" : note + " | ") + context; // sem IA: guarda o que ele disse
        else if (ai != null && !ai.note().isBlank() && !norm(ai.note()).equals(norm(merchant))) note = (note.isBlank() ? "" : note + " | ") + ai.note();

        AccountDTO account = pickAccount(body.get("card"), ai != null && !ai.account().isBlank() ? ai.account() : body.get("account"));
        String category = ai != null && ai.category() != null ? ai.category() : pickCategory(body.get("category"), merchant);
        int split = ai == null ? 1 : ai.split();
        BigDecimal amount = split > 1 ? total.divide(BigDecimal.valueOf(split), 2, java.math.RoundingMode.HALF_UP) : total;

        String shop = merchant.isBlank() ? "Apple Pay" : merchant;
        String what = ai != null && !ai.description().isBlank() ? ai.description() + " (" + shop + ")" : shop;
        String description = what + (note.isBlank() ? "" : " — " + note);
        if (description.length() > 250) description = description.substring(0, 250);

        Integer categoryId = jdbc.queryForObject("SELECT category_id FROM category WHERE description = ?", Integer.class, category);
        Integer id = jdbc.queryForObject("""
                INSERT INTO transactions (owner_id, account_id, category_id, description, timestamp, amount, operation_type, import_source)
                VALUES (1, ?, ?, ?, ?, ?, 'EXPENSE'::operation, 'apple-pay') RETURNING transactions_id""",
                Integer.class, account.getAccountId(), categoryId, description, date, amount);
        jdbc.update("UPDATE account SET balance = balance - ? WHERE account_id = ?", amount, account.getAccountId());
        cache.delete("radar");
        BigDecimal balance = jdbc.queryForObject("SELECT balance FROM account WHERE account_id = ?", BigDecimal.class, account.getAccountId());

        java.util.Locale pt = java.util.Locale.forLanguageTag("pt-BR");
        String share = split > 1 ? String.format(pt, "R$ %,.2f (sua parte de R$ %,.2f ÷ %d)", amount, total, split) : String.format(pt, "R$ %,.2f", amount);
        String message = share + " · " + what + " · " + category + " · " + account.getDescription();
        out.put("ok", true);
        out.put("id", id);
        out.put("valor", amount);
        out.put("valor_total", total);
        out.put("dividido_por", split);
        out.put("categoria", category);
        out.put("conta", account.getDescription());
        out.put("saldo_da_conta", balance);
        out.put("interpretado_pela_ia", ai != null);
        out.put("mensagem", "Registrado: " + message);

        try {
            Long chat = ownerRepository.findById(1).map(OwnerEntity::getTelegramChatId).orElse(null);
            if (chat != null) telegram.sendReply(chat, "📱 Apple Pay registrado\n" + message + (note.isBlank() ? "" : "\nNota: " + note));
        } catch (RuntimeException e) {
            log.warn("Aviso no Telegram falhou: {}", e.getMessage());
        }
        return out;
    }

    @Autowired
    TransferService transfers;

    private Integer accountIdByName(String name) {
        String h = norm(name);
        if (h.isEmpty()) return null;
        for (AccountDTO a : accountService.listAllAccounts()) {
            String n = norm(a.getDescription());
            if (h.equals(n) || h.contains(n) || n.contains(h)) return a.getAccountId();
        }
        return null;
    }

    private static final java.util.regex.Pattern INCOME_WORDS = java.util.regex.Pattern.compile(
            "\\b(recebi|ganhei|caiu|devolveu|devolveram|reembols\\w*|me pagou|me pagaram|salario|entrou|pix recebido)\\b");
    private static final java.util.regex.Pattern SPENT_WORDS = java.util.regex.Pattern.compile("\\b(paguei|gastei|comprei|abasteci)\\b");

    private boolean soundsLikeIncome(String context) {
        String c = norm(context);
        return INCOME_WORDS.matcher(c).find() && !SPENT_WORDS.matcher(c).find();
    }

    /**
     * Atalho "Registrar no Flux" (voz ou texto, sem Carteira): a IA entende se foi gasto ou entrada, o valor, o que foi, a categoria e a conta.
     * Gastos seguem o mesmo caminho do Apple Pay; entradas ("recebi um pix de 2 reais") entram como INCOME.
     */
    @Transactional
    public Map<String, Object> registerNote(Map<String, String> body) {
        String context = body.getOrDefault("context", "").trim();
        if (context.isBlank()) throw new IllegalArgumentException("frase vazia");
        if (context.length() > 600) context = context.substring(0, 600);
        if (!gemini.isConfigured()) throw new IllegalArgumentException("IA indisponível");
        List<String> categories = categoryService.listAllCategories().stream().map(c -> c.getCategoryDescription()).sorted().toList();
        List<String> accounts = accountService.listAllAccounts().stream().map(AccountDTO::getDescription).toList();
        tools.jackson.databind.JsonNode n;
        try {
            String raw = gemini.generate("""
                    Você interpreta uma frase do dono de um app financeiro sobre um lançamento. Responda SOMENTE um JSON puro:
                    {"tipo": "gasto", "entrada" (recebeu dinheiro, pix recebido, salário, reembolso) ou "transferencia" (moveu dinheiro entre contas dele),
                     "valor": número em reais com ponto decimal ("1 real" = 1, "dois e cinquenta" = 2.5) ou null,
                     "descricao": texto curto do que foi (ex.: "Pix recebido", "Pastelzinho") ou null,
                     "categoria": UMA da lista ou null (entrada de pix de terceiros: "Entradas de terceiros"; salário: "Renda"),
                     "conta": nome de uma conta da lista só se ele citou, ou null,
                     "conta_origem": só em transferencia: conta de onde saiu, da lista, ou null,
                     "conta_destino": só em transferencia: conta para onde foi, da lista, ou null,
                     "dividido_por": inteiro >= 1 (só para gasto dividido), senão 1}
                    Não invente. Categorias: %s
                    Contas: %s""".formatted(String.join(", ", categories), String.join(", ", accounts)), context)
                    .replaceAll("(?s)^```(?:json)?\\s*|\\s*```$", "").trim();
            n = JSON.readTree(raw);
        } catch (RuntimeException e) {
            log.warn("Interpretação da frase falhou: {}", e.getMessage());
            throw new IllegalArgumentException("a IA não conseguiu interpretar agora");
        }
        BigDecimal value;
        try {
            value = parseAmount(n.path("valor").asString(""));
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("não achei o valor na frase");
        }
        String what = n.path("descricao").asString("").trim();

        String kind = n.path("tipo").asString("").toLowerCase();
        if (kind.startsWith("transfer")) {
            Integer fromId = accountIdByName(n.path("conta_origem").asString(""));
            Integer toId = accountIdByName(n.path("conta_destino").asString(""));
            if (fromId == null || toId == null) throw new IllegalArgumentException("não entendi de qual conta para qual conta");
            return transfers.move(fromId, toId, value.toPlainString(), null, what.isBlank() ? "" : what);
        }
        // Modelos pequenos às vezes erram o tipo (ex.: respondem a categoria): palavras claras da frase decidem também.
        boolean income = kind.startsWith("entrada") || kind.equals("renda") || soundsLikeIncome(context);
        if (!income) {
            Map<String, String> expense = new java.util.HashMap<>();
            expense.put("merchant", what);
            expense.put("amount", value.toPlainString());
            expense.put("context", context);
            return registerPayment(expense);
        }

        String dedupe = "apay:" + sha256("in|" + norm(what) + "|" + value + "|" + LocalDate.now(InsightsService.ZONE)).substring(0, 24);
        Map<String, Object> out = new LinkedHashMap<>();
        if (cache.increment(dedupe, Duration.ofSeconds(90)) > 1) {
            out.put("ok", true);
            out.put("duplicado", true);
            out.put("mensagem", "Essa entrada já foi registrada agora há pouco.");
            return out;
        }
        AccountDTO account = pickAccount(null, n.path("conta").asString(""));
        String category = matchCategory(n.path("categoria").asString(""), categories);
        if (category == null) category = matchCategory("Entradas de terceiros", categories);
        if (category == null) category = categories.get(0);
        String description = (what.isBlank() ? "Entrada" : what) + " — " + context;
        if (description.length() > 250) description = description.substring(0, 250);

        Integer categoryId = jdbc.queryForObject("SELECT category_id FROM category WHERE description = ?", Integer.class, category);
        Integer id = jdbc.queryForObject("""
                INSERT INTO transactions (owner_id, account_id, category_id, description, timestamp, amount, operation_type, import_source)
                VALUES (1, ?, ?, ?, ?, ?, 'INCOME'::operation, 'apple-pay') RETURNING transactions_id""",
                Integer.class, account.getAccountId(), categoryId, description, LocalDate.now(InsightsService.ZONE), value);
        jdbc.update("UPDATE account SET balance = balance + ? WHERE account_id = ?", value, account.getAccountId());
        cache.delete("radar");
        BigDecimal balance = jdbc.queryForObject("SELECT balance FROM account WHERE account_id = ?", BigDecimal.class, account.getAccountId());

        String message = String.format(java.util.Locale.forLanguageTag("pt-BR"), "R$ %,.2f · %s · %s · %s",
                value, what.isBlank() ? "Entrada" : what, category, account.getDescription());
        out.put("ok", true);
        out.put("id", id);
        out.put("tipo", "entrada");
        out.put("valor", value);
        out.put("categoria", category);
        out.put("conta", account.getDescription());
        out.put("saldo_da_conta", balance);
        out.put("mensagem", "Entrada registrada: " + message);
        try {
            Long chat = ownerRepository.findById(1).map(OwnerEntity::getTelegramChatId).orElse(null);
            if (chat != null) telegram.sendReply(chat, "📥 Entrada registrada pelo atalho\n" + message);
        } catch (RuntimeException e) {
            log.warn("Aviso no Telegram falhou: {}", e.getMessage());
        }
        return out;
    }

    /** Desfaz um registro do Apple Pay (só dos últimos 20, só os marcados apple-pay): apaga e devolve o valor à conta. */
    @Transactional
    public Map<String, Object> undo(long id) {
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT transactions_id, account_id, amount FROM transactions
                WHERE import_source = 'apple-pay' AND transactions_id = ?
                  AND transactions_id IN (SELECT transactions_id FROM transactions WHERE import_source = 'apple-pay' ORDER BY transactions_id DESC LIMIT 20)""", id);
        Map<String, Object> out = new LinkedHashMap<>();
        if (rows.isEmpty()) {
            out.put("ok", false);
            out.put("mensagem", "Não encontrei esse registro para desfazer.");
            return out;
        }
        boolean income = "INCOME".equals(jdbc.queryForObject("SELECT operation_type::text FROM transactions WHERE transactions_id = ?", String.class, id));
        jdbc.update("DELETE FROM transactions WHERE transactions_id = ?", id);
        jdbc.update("UPDATE account SET balance = balance " + (income ? "-" : "+") + " ? WHERE account_id = ?",
                rows.get(0).get("amount"), rows.get(0).get("account_id"));
        cache.delete("radar");
        out.put("ok", true);
        out.put("mensagem", "Desfeito: " + (income ? "a entrada" : "o gasto") + " foi apagada e o saldo da conta voltou.");
        return out;
    }

    /** Lista do que veio do Apple Pay (para conferência na tela). */
    public List<Map<String, Object>> recent() {
        return jdbc.queryForList("""
                SELECT t.transactions_id AS id, t.timestamp AS data, t.description AS descricao, t.amount AS valor,
                       c.description AS categoria, a.description AS conta
                FROM transactions t JOIN category c ON c.category_id = t.category_id JOIN account a ON a.account_id = t.account_id
                WHERE t.import_source = 'apple-pay' ORDER BY t.transactions_id DESC LIMIT 15""")
                .stream().map(m -> (Map<String, Object>) new LinkedHashMap<>(m)).collect(Collectors.toList());
    }
}
