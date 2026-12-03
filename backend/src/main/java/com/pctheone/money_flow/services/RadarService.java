package com.pctheone.money_flow.services;

import com.pctheone.money_flow.dto.AccountDTO;
import com.pctheone.money_flow.dto.TransactionDTO;
import com.pctheone.money_flow.enums.OperationTypeEnum;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.stream.Collectors;

/**
 * Central de monitoramento: previsão do mês, orçamentos, assinaturas/gastos fixos, lançamentos fora do padrão,
 * metas e agenda. Tudo calculado dos lançamentos (sem IA); a IA e os alertas consomem este resultado.
 */
@Service
public class RadarService {

    private static final String REFUND_CATEGORY = "Estorno";

    @Autowired
    LedgerService ledger;

    @Autowired
    AccountService accountService;

    @Autowired
    SettingsService settings;

    private static boolean isRefund(TransactionDTO t) {
        return t.getOperationType() == OperationTypeEnum.INCOME && REFUND_CATEGORY.equalsIgnoreCase(t.getCategoryDescription());
    }

    /** Gasto "de verdade": despesa, sem transferência entre contas próprias. */
    private static boolean isSpend(TransactionDTO t) {
        return t.getOperationType() == OperationTypeEnum.EXPENSE;
    }

    /** Chave estável de um estabelecimento/descrição: sem acentos, números e pontuação. */
    static String merchantKey(String description) {
        String n = Normalizer.normalize(description == null ? "" : description, Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "").toLowerCase().replaceAll("[^a-z ]", " ").replaceAll("\\s+", " ").trim();
        // O mesmo estabelecimento chega com prefixos diferentes (Pix enviado, QR Code, débito...): tira o prefixo.
        String bare = n.replaceFirst("^(transferencia (enviada|recebida)( pelo pix)?|pix qr code payment to|compra no debito( via nupay)?|pagamento de fatura|pix)\\s*", "").trim();
        if (!bare.isEmpty()) n = bare;
        String[] w = n.split(" ");
        return String.join(" ", java.util.Arrays.copyOf(w, Math.min(w.length, 6)));
    }

    private static BigDecimal median(List<BigDecimal> values) {
        List<BigDecimal> s = values.stream().sorted().toList();
        if (s.isEmpty()) return BigDecimal.ZERO;
        int mid = s.size() / 2;
        return s.size() % 2 == 1 ? s.get(mid) : s.get(mid - 1).add(s.get(mid)).divide(BigDecimal.valueOf(2), 2, RoundingMode.HALF_UP);
    }

    @Autowired
    CacheService cache;

    private static final tools.jackson.databind.ObjectMapper JSON = new tools.jackson.databind.ObjectMapper();

    /** Radar com cache de 30 s no Redis; qualquer lançamento ou configuração nova limpa o cache. */
    @SuppressWarnings("unchecked")
    public Map<String, Object> compute() {
        String cached = cache.get("radar");
        if (cached != null) {
            try {
                return JSON.readValue(cached, Map.class);
            } catch (RuntimeException e) {
                cache.delete("radar");
            }
        }
        Map<String, Object> fresh = computeFresh();
        try {
            cache.put("radar", JSON.writeValueAsString(fresh), java.time.Duration.ofSeconds(30));
        } catch (RuntimeException ignored) {
            // sem cache nesta vez
        }
        return fresh;
    }

    private Map<String, Object> computeFresh() {
        LocalDate today = LocalDate.now(InsightsService.ZONE);
        LocalDate monthStart = today.withDayOfMonth(1);
        LocalDate from = today.minusMonths(6).withDayOfMonth(1);
        List<TransactionDTO> all = ledger.all(from, today);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("hoje", today.toString());
        out.put("previsao", forecast(all, today, monthStart));
        out.put("orcamentos", budgets(all, today, monthStart));
        List<Map<String, Object>> subs = subscriptions(all, today);
        out.put("assinaturas", subs);
        out.put("compromissos_mensais", subs.stream().map(s -> (BigDecimal) s.get("valor")).reduce(BigDecimal.ZERO, BigDecimal::add));
        out.put("fora_do_padrao", anomalies(all, today));
        out.put("maiores_gastos_30d", topMerchants(all, today));
        out.put("metas", goals(today));
        out.put("agenda", agenda(subs, today));
        return out;
    }

    // ------------------------------------------------------------ previsão do mês

    private Map<String, Object> forecast(List<TransactionDTO> all, LocalDate today, LocalDate monthStart) {
        BigDecimal free = BigDecimal.ZERO;
        for (AccountDTO a : accountService.listAllAccounts()) {
            if (!InsightsService.isBenefit(a.getDescription()) && a.getAmount() != null) free = free.add(a.getAmount());
        }
        LocalDate since = today.minusDays(29);
        BigDecimal last30 = BigDecimal.ZERO;
        BigDecimal income = BigDecimal.ZERO;
        BigDecimal expense = BigDecimal.ZERO;
        for (TransactionDTO t : all) {
            if (InsightsService.isBenefit(t.getAccountDescription())) continue; // VR tem planejamento próprio
            if (isSpend(t) && !t.getDate().isBefore(since)) last30 = last30.add(t.getAmount());
            if (t.getDate().isBefore(monthStart)) continue;
            if (t.getOperationType() == OperationTypeEnum.INCOME && !isRefund(t)) income = income.add(t.getAmount());
            else if (isSpend(t)) expense = expense.add(t.getAmount());
            else if (isRefund(t)) expense = expense.subtract(t.getAmount());
        }
        // Renda média dos 3 últimos meses fechados (sem VR, sem estorno, sem transferência própria).
        LocalDate avgFrom = monthStart.minusMonths(3);
        BigDecimal incomeLast3 = BigDecimal.ZERO;
        for (TransactionDTO t : all) {
            if (InsightsService.isBenefit(t.getAccountDescription())) continue;
            if (t.getOperationType() == OperationTypeEnum.INCOME && !isRefund(t)
                    && !t.getDate().isBefore(avgFrom) && t.getDate().isBefore(monthStart)) incomeLast3 = incomeLast3.add(t.getAmount());
        }
        BigDecimal avgIncome = incomeLast3.divide(BigDecimal.valueOf(3), 2, RoundingMode.HALF_UP);
        BigDecimal pace = last30.divide(BigDecimal.valueOf(30), 2, RoundingMode.HALF_UP);
        int daysLeft = today.lengthOfMonth() - today.getDayOfMonth();
        Map<String, Object> f = new LinkedHashMap<>();
        f.put("saldo_livre", free);
        f.put("ritmo_diario_30d", pace);
        f.put("gasto_30d", last30);
        f.put("entrada_no_mes", income);
        f.put("gasto_no_mes", expense);
        f.put("dias_restantes_no_mes", daysLeft);
        BigDecimal withoutIncome = free.subtract(pace.multiply(BigDecimal.valueOf(daysLeft)));
        BigDecimal expectedIncome = avgIncome.subtract(income).max(BigDecimal.ZERO);
        f.put("renda_media_mensal_3m", avgIncome);
        f.put("saldo_livre_previsto_fim_do_mes_sem_novas_entradas", withoutIncome);
        f.put("saldo_livre_previsto_fim_do_mes_com_renda_media", withoutIncome.add(expectedIncome));
        f.put("dias_ate_zerar", pace.signum() > 0 && free.signum() > 0 ? free.divide(pace, 0, RoundingMode.DOWN).intValue() : null);
        f.put("data_prevista_zerar", pace.signum() > 0 && free.signum() > 0
                ? today.plusDays(free.divide(pace, 0, RoundingMode.DOWN).longValue()).toString() : null);
        return f;
    }

    // ------------------------------------------------------------ orçamentos

    /** Orçamentos do mês com o consumo; usado também pelos alertas. */
    public List<Map<String, Object>> budgetStatus() {
        LocalDate today = LocalDate.now(InsightsService.ZONE);
        LocalDate monthStart = today.withDayOfMonth(1);
        return budgets(ledger.all(monthStart, today), today, monthStart);
    }

    private List<Map<String, Object>> budgets(List<TransactionDTO> all, LocalDate today, LocalDate monthStart) {
        Map<String, BigDecimal> limits = settings.budgets();
        Map<String, BigDecimal> spent = new TreeMap<>();
        for (TransactionDTO t : all) {
            if (isSpend(t) && !t.getDate().isBefore(monthStart)) spent.merge(t.getCategoryDescription(), t.getAmount(), BigDecimal::add);
        }
        int dim = today.lengthOfMonth();
        List<Map<String, Object>> out = new ArrayList<>();
        limits.forEach((cat, limit) -> {
            BigDecimal s = spent.getOrDefault(cat, BigDecimal.ZERO);
            BigDecimal projected = today.getDayOfMonth() >= 3
                    ? s.multiply(BigDecimal.valueOf(dim)).divide(BigDecimal.valueOf(today.getDayOfMonth()), 2, RoundingMode.HALF_UP) : s;
            int pct = s.multiply(BigDecimal.valueOf(100)).divide(limit, 0, RoundingMode.HALF_UP).intValue();
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("categoria", cat);
            m.put("limite", limit);
            m.put("gasto", s);
            m.put("restante", limit.subtract(s));
            m.put("percentual", pct);
            m.put("previsto_no_mes", projected);
            m.put("situacao", pct >= 100 ? "estourado" : projected.compareTo(limit) > 0 ? "vai_estourar" : pct >= 80 ? "atencao" : "ok");
            out.add(m);
        });
        out.sort(Comparator.comparing((Map<String, Object> m) -> (Integer) m.get("percentual")).reversed());
        return out;
    }

    // ------------------------------------------------------------ assinaturas e gastos fixos

    private List<Map<String, Object>> subscriptions(List<TransactionDTO> all, LocalDate today) {
        Map<String, List<TransactionDTO>> groups = all.stream()
                .filter(RadarService::isSpend)
                .filter(t -> !merchantKey(t.getDescription()).isBlank())
                .collect(Collectors.groupingBy(t -> merchantKey(t.getDescription())));
        List<Map<String, Object>> out = new ArrayList<>();
        groups.forEach((key, list) -> {
            Set<String> months = list.stream().map(t -> t.getDate().toString().substring(0, 7)).collect(Collectors.toCollection(TreeSet::new));
            if (months.size() < 3) return;
            BigDecimal med = median(list.stream().map(TransactionDTO::getAmount).toList());
            if (med.signum() <= 0) return;
            long close = list.stream().filter(t -> t.getAmount().subtract(med).abs().compareTo(med.multiply(new BigDecimal("0.20"))) <= 0).count();
            if (close * 100 < list.size() * 70L) return; // valores variam demais: não é um fixo
            // no máximo ~1,5 ocorrência por mês, senão é hábito de consumo (ex.: restaurante), não assinatura
            if (list.size() > months.size() * 1.5) return;
            TransactionDTO last = list.stream().max(Comparator.comparing(TransactionDTO::getDate)).get();
            LocalDate next = last.getDate().plusMonths(1);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("nome", last.getDescription());
            m.put("categoria", last.getCategoryDescription());
            m.put("valor", med);
            m.put("meses_com_cobranca", months.size());
            m.put("ultima_cobranca", last.getDate().toString());
            m.put("proxima_prevista", next.toString());
            m.put("atrasada", next.isBefore(today.minusDays(5)));
            out.add(m);
        });
        out.sort(Comparator.comparing((Map<String, Object> m) -> (BigDecimal) m.get("valor")).reversed());
        return out.stream().limit(12).toList();
    }

    // ------------------------------------------------------------ fora do padrão

    private List<Map<String, Object>> anomalies(List<TransactionDTO> all, LocalDate today) {
        LocalDate recentFrom = today.minusDays(29);
        Map<String, List<BigDecimal>> history = new LinkedHashMap<>();
        for (TransactionDTO t : all) {
            if (isSpend(t) && t.getDate().isBefore(recentFrom)) history.computeIfAbsent(t.getCategoryDescription(), k -> new ArrayList<>()).add(t.getAmount());
        }
        List<Map<String, Object>> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (TransactionDTO t : all) {
            if (!isSpend(t) || t.getDate().isBefore(recentFrom)) continue;
            List<BigDecimal> h = history.getOrDefault(t.getCategoryDescription(), List.of());
            BigDecimal med = median(h);
            boolean high = h.size() >= 4 && t.getAmount().compareTo(new BigDecimal("100")) >= 0 && t.getAmount().compareTo(med.multiply(BigDecimal.valueOf(3))) > 0;
            String dupKey = t.getDate() + "|" + merchantKey(t.getDescription()) + "|" + t.getAmount();
            boolean dup = !seen.add(dupKey);
            if (!high && !dup) continue;
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("tipo", dup ? "possivel_duplicado" : "valor_alto");
            m.put("data", t.getDate().toString());
            m.put("descricao", t.getDescription());
            m.put("categoria", t.getCategoryDescription());
            m.put("valor", t.getAmount());
            m.put("motivo", dup ? "mesmo valor e descrição no mesmo dia"
                    : "bem acima do típico da categoria (mediana R$ " + med.setScale(2, RoundingMode.HALF_UP) + ")");
            out.add(m);
        }
        out.sort(Comparator.comparing((Map<String, Object> m) -> (String) m.get("data")).reversed());
        return out.stream().limit(8).toList();
    }

    private List<Map<String, Object>> topMerchants(List<TransactionDTO> all, LocalDate today) {
        LocalDate since = today.minusDays(29);
        Map<String, BigDecimal> sum = new LinkedHashMap<>();
        Map<String, Integer> count = new LinkedHashMap<>();
        Map<String, String> label = new LinkedHashMap<>();
        for (TransactionDTO t : all) {
            if (!isSpend(t) || t.getDate().isBefore(since)) continue;
            String k = merchantKey(t.getDescription());
            sum.merge(k, t.getAmount(), BigDecimal::add);
            count.merge(k, 1, Integer::sum);
            label.putIfAbsent(k, t.getDescription());
        }
        return sum.entrySet().stream().sorted(Map.Entry.<String, BigDecimal>comparingByValue().reversed()).limit(6).map(e -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("nome", label.get(e.getKey()));
            m.put("total", e.getValue());
            m.put("vezes", count.get(e.getKey()));
            return m;
        }).collect(Collectors.toList());
    }

    // ------------------------------------------------------------ metas e agenda

    private List<Map<String, Object>> goals(LocalDate today) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (JsonNode g : settings.goals()) {
            BigDecimal target = BigDecimal.valueOf(g.path("target").asDouble());
            BigDecimal saved = BigDecimal.valueOf(g.path("saved").asDouble());
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", g.path("id").asString());
            m.put("nome", g.path("name").asString());
            m.put("alvo", target);
            m.put("guardado", saved);
            m.put("percentual", Math.min(100, saved.multiply(BigDecimal.valueOf(100)).divide(target, 0, RoundingMode.HALF_UP).intValue()));
            String deadline = g.path("deadline").asString("");
            if (!deadline.isBlank()) {
                LocalDate d = LocalDate.parse(deadline);
                long months = Math.max(1, ChronoUnit.MONTHS.between(today.withDayOfMonth(1), d.withDayOfMonth(1)));
                m.put("prazo", deadline);
                m.put("guardar_por_mes", target.subtract(saved).max(BigDecimal.ZERO).divide(BigDecimal.valueOf(months), 2, RoundingMode.UP));
            }
            out.add(m);
        }
        return out;
    }

    private List<Map<String, Object>> agenda(List<Map<String, Object>> subs, LocalDate today) {
        LocalDate horizon = today.plusDays(14);
        List<Map<String, Object>> out = new ArrayList<>();
        LocalDate credit = today.withDayOfMonth(1).plusMonths(1);
        if (!credit.isAfter(horizon)) {
            BigDecimal c = settings.vrCredit();
            out.add(event(credit, "Crédito do VR", c));
        }
        for (Map<String, Object> s : subs) {
            LocalDate next = LocalDate.parse((String) s.get("proxima_prevista"));
            if (!next.isBefore(today) && !next.isAfter(horizon)) out.add(event(next, (String) s.get("nome"), (BigDecimal) s.get("valor")));
        }
        for (JsonNode g : settings.goals()) {
            String d = g.path("deadline").asString("");
            if (!d.isBlank() && !LocalDate.parse(d).isBefore(today) && !LocalDate.parse(d).isAfter(horizon)) {
                out.add(event(LocalDate.parse(d), "Prazo da meta: " + g.path("name").asString(), null));
            }
        }
        out.sort(Comparator.comparing(m -> (String) m.get("data")));
        return out;
    }

    private static Map<String, Object> event(LocalDate date, String title, BigDecimal value) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("data", date.toString());
        m.put("titulo", title);
        m.put("valor", value);
        return m;
    }
}
