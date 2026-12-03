package com.pctheone.money_flow.services;

import com.pctheone.money_flow.dto.AccountDTO;
import com.pctheone.money_flow.dto.TransactionDTO;
import com.pctheone.money_flow.enums.OperationTypeEnum;
import com.pctheone.money_flow.repositories.TransactionsRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.Normalizer;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Números e alertas determinísticos (sem IA): gasto diário sugerido do VR (cai todo dia 1, gasto de seg a qui),
 * folga do dinheiro livre e avisos. A IA usa isto como base para explicar e sugerir.
 */
@Service
public class InsightsService {

    public static final ZoneId ZONE = ZoneId.of("America/Sao_Paulo");
    private static final String REFUND_CATEGORY = "Estorno";

    public record Alert(String level, String title, String text) {}

    @Autowired
    AccountService accountService;

    @Autowired
    TransactionsRepository transactions;

    @Autowired
    RadarService radar;

    public static boolean isBenefit(String description) {
        String n = Normalizer.normalize(description == null ? "" : description.trim(), Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "").toLowerCase();
        return n.equals("vr") || n.equals("va") || n.startsWith("vr ") || n.startsWith("vr-")
                || n.startsWith("vale refeicao") || n.startsWith("vale alimentacao");
    }

    /** Dias em que o VR é gasto (seg–qui) entre from (inclusive) e to (exclusivo). */
    static int spendingDays(LocalDate from, LocalDate to) {
        int n = 0;
        for (LocalDate d = from; d.isBefore(to); d = d.plusDays(1)) {
            DayOfWeek w = d.getDayOfWeek();
            if (w.getValue() >= DayOfWeek.MONDAY.getValue() && w.getValue() <= DayOfWeek.THURSDAY.getValue()) n++;
        }
        return n;
    }

    private static BigDecimal perDay(BigDecimal amount, int days) {
        if (days <= 0) return null;
        return amount.max(BigDecimal.ZERO).divide(BigDecimal.valueOf(days), 2, RoundingMode.DOWN);
    }

    public Map<String, Object> compute() {
        LocalDate today = LocalDate.now(ZONE);
        LocalDate periodStart = today.withDayOfMonth(1);
        LocalDate nextBenefit = periodStart.plusMonths(1);

        BigDecimal vr = BigDecimal.ZERO;
        BigDecimal free = BigDecimal.ZERO;
        List<Integer> vrAccountIds = new ArrayList<>();
        for (AccountDTO a : accountService.listAllAccounts()) {
            BigDecimal amount = a.getAmount() == null ? BigDecimal.ZERO : a.getAmount();
            if (isBenefit(a.getDescription())) { vr = vr.add(amount); vrAccountIds.add(a.getAccountId()); } else free = free.add(amount);
        }

        List<TransactionDTO> monthTx = transactions.listAllTransaction(periodStart, today);
        BigDecimal vrSpentToday = BigDecimal.ZERO;
        BigDecimal vrSpentMonth = BigDecimal.ZERO;
        BigDecimal income = BigDecimal.ZERO;
        BigDecimal expense = BigDecimal.ZERO;
        Map<String, BigDecimal> catMonth = new LinkedHashMap<>();
        for (TransactionDTO t : monthTx) {
            if (t.getOperationType() == OperationTypeEnum.TRANSFER) continue;
            boolean refund = t.getOperationType() == OperationTypeEnum.INCOME && REFUND_CATEGORY.equalsIgnoreCase(t.getCategoryDescription());
            if (t.getOperationType() == OperationTypeEnum.INCOME && !refund) {
                income = income.add(t.getAmount());
            } else {
                BigDecimal signed = refund ? t.getAmount().negate() : t.getAmount();
                expense = expense.add(signed);
                catMonth.merge(refund ? REFUND_CATEGORY : t.getCategoryDescription(), signed, BigDecimal::add);
            }
        }
        // A listagem geral exclui o VR (carteira de benefício): o gasto do VR vem conta a conta.
        for (Integer vrId : vrAccountIds) {
            for (TransactionDTO t : transactions.listAllTransactionByAccount(periodStart, today, vrId)) {
                if (t.getOperationType() == OperationTypeEnum.TRANSFER) continue;
                // Entrada no VR é o crédito do benefício; só "Estorno" abate o gasto.
                boolean refund = t.getOperationType() == OperationTypeEnum.INCOME
                        && REFUND_CATEGORY.equalsIgnoreCase(t.getCategoryDescription());
                if (t.getOperationType() != OperationTypeEnum.EXPENSE && !refund) continue;
                BigDecimal signed = refund ? t.getAmount().negate() : t.getAmount();
                vrSpentMonth = vrSpentMonth.add(signed);
                if (t.getDate().equals(today)) vrSpentToday = vrSpentToday.add(signed);
            }
        }

        int vrDaysLeft = spendingDays(today, nextBenefit);
        int calendarDaysLeft = (int) java.time.temporal.ChronoUnit.DAYS.between(today, nextBenefit);
        int vrDaysAfterToday = spendingDays(today.plusDays(1), nextBenefit);
        boolean spendingDay = spendingDays(today, today.plusDays(1)) == 1;
        // Hoje: o que ainda cabe no dia (o gasto de hoje já saiu do saldo). Dias seguintes: o que sobra
        // depois de gastar o restante de hoje, dividido pelos dias de gasto que faltam: gastar a mais hoje reduz esse valor.
        BigDecimal vrDaily;
        BigDecimal vrRemainingToday = null;
        if (spendingDay) {
            BigDecimal allowance = perDay(vr.add(vrSpentToday), vrDaysLeft);
            vrRemainingToday = allowance == null ? null : allowance.subtract(vrSpentToday).max(BigDecimal.ZERO);
            vrDaily = vrRemainingToday;
        } else {
            vrDaily = perDay(vr, vrDaysLeft);
        }
        BigDecimal vrNextDays = perDay(vr.subtract(vrRemainingToday == null ? BigDecimal.ZERO : vrRemainingToday), vrDaysAfterToday);
        BigDecimal freeDaily = perDay(free, calendarDaysLeft);

        List<Alert> alerts = new ArrayList<>();
        if (vr.signum() > 0 && vrDaysLeft == 0) {
            alerts.add(new Alert("info", "VR sem dias de gasto", "Não há seg–qui até o próximo crédito (" + nextBenefit + ")."));
        }
        if (spendingDay && vrDaily != null) {
            // gasto de hoje já descontado do saldo; compara com o que era sugerido ao começar o dia
            BigDecimal startOfDayDaily = perDay(vr.add(vrSpentToday), vrDaysLeft);
            if (startOfDayDaily != null && vrSpentToday.compareTo(startOfDayDaily) > 0) {
                alerts.add(new Alert("warn", "Passou do limite do VR hoje",
                        "Hoje você gastou R$ " + fmt(vrSpentToday) + " no VR; o sugerido era R$ " + fmt(startOfDayDaily)
                                + ". O limite dos próximos dias cai para "
                                + (vrNextDays == null ? "—" : "R$ " + fmt(vrNextDays) + " por dia") + "."));
            }
        }
        if (vr.compareTo(new BigDecimal("50")) < 0 && vrDaysLeft > 0) {
            alerts.add(new Alert("danger", "VR quase acabando",
                    "Restam R$ " + fmt(vr) + " para " + vrDaysLeft + " dias de gasto até " + nextBenefit + "."));
        }
        if (free.compareTo(new BigDecimal("100")) < 0) {
            alerts.add(new Alert("warn", "Dinheiro livre baixo",
                    "Saldo fora do VR: R$ " + fmt(free) + (freeDaily != null ? " (≈ R$ " + fmt(freeDaily) + " por dia até o dia 1)." : ".")));
        }
        if (expense.compareTo(income) > 0 && expense.signum() > 0 && today.getDayOfMonth() >= 7) {
            alerts.add(new Alert("warn", "Gasto acima da entrada no mês",
                    "Entrou R$ " + fmt(income) + " e saiu R$ " + fmt(expense) + " em " + periodStart.getMonth().getValue() + "/" + periodStart.getYear() + "."));
        }
        // categoria disparada: este mês acima de 1,5x a média dos 3 meses anteriores (e pelo menos R$ 100)
        Map<String, BigDecimal> prev = new LinkedHashMap<>();
        for (TransactionDTO t : transactions.listAllTransaction(periodStart.minusMonths(3), periodStart.minusDays(1))) {
            if (t.getOperationType() == OperationTypeEnum.EXPENSE) prev.merge(t.getCategoryDescription(), t.getAmount(), BigDecimal::add);
        }
        catMonth.forEach((cat, value) -> {
            BigDecimal avg = prev.getOrDefault(cat, BigDecimal.ZERO).divide(BigDecimal.valueOf(3), 2, RoundingMode.HALF_UP);
            if (value.compareTo(new BigDecimal("100")) >= 0 && value.compareTo(avg.multiply(new BigDecimal("1.5"))) > 0 && !REFUND_CATEGORY.equals(cat)) {
                alerts.add(new Alert("warn", "Categoria acima do normal: " + cat,
                        "R$ " + fmt(value) + " neste mês contra média de R$ " + fmt(avg) + " nos 3 meses anteriores."));
            }
        });

        for (Map<String, Object> b : radar.budgetStatus()) {
            String situation = (String) b.get("situacao");
            if (situation.equals("ok")) continue;
            String level = situation.equals("estourado") ? "danger" : "warn";
            String title = (situation.equals("estourado") ? "Orçamento estourado: " : situation.equals("vai_estourar") ? "Orçamento vai estourar: " : "Orçamento perto do limite: ") + b.get("categoria");
            alerts.add(new Alert(level, title, "Gasto R$ " + fmt((BigDecimal) b.get("gasto")) + " de R$ " + fmt((BigDecimal) b.get("limite"))
                    + " (" + b.get("percentual") + "%); no ritmo atual fecha o mês em R$ " + fmt((BigDecimal) b.get("previsto_no_mes")) + "."));
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("today", today.toString());
        out.put("nextBenefitDate", nextBenefit.toString());
        out.put("vrBalance", vr);
        out.put("vrSpendingDaysLeft", vrDaysLeft);
        out.put("vrDailySuggested", vrDaily);
        out.put("vrDailyNextDays", vrNextDays);
        out.put("vrSpentToday", vrSpentToday);
        out.put("vrSpentThisMonth", vrSpentMonth);
        out.put("isSpendingDay", spendingDay);
        out.put("freeBalance", free);
        out.put("freeDaysLeft", calendarDaysLeft);
        out.put("freeDailySuggested", freeDaily);
        out.put("monthIncome", income);
        out.put("monthExpense", expense);
        out.put("alerts", alerts);
        return out;
    }

    /** Texto compacto dos números acima, para o prompt da IA e para o aviso diário do Telegram. */
    public String describe(Map<String, Object> d) {
        StringBuilder sb = new StringBuilder();
        sb.append("Hoje: ").append(d.get("today")).append(" (próximo crédito do VR em ").append(d.get("nextBenefitDate")).append(")\n");
        sb.append("VR: saldo R$ ").append(d.get("vrBalance")).append("; dias de gasto (seg–qui) restantes: ").append(d.get("vrSpendingDaysLeft"))
                .append("; gasto diário sugerido: ").append(d.get("vrDailySuggested") == null ? "n/a" : "R$ " + d.get("vrDailySuggested"))
                .append("; limite dos dias seguintes (depois de gastar o restante de hoje): ")
                .append(d.get("vrDailyNextDays") == null ? "n/a" : "R$ " + d.get("vrDailyNextDays"))
                .append("; gasto hoje: R$ ").append(d.get("vrSpentToday")).append('\n');
        sb.append("Dinheiro livre (fora do VR): R$ ").append(d.get("freeBalance")).append(" por ").append(d.get("freeDaysLeft"))
                .append(" dias; sugerido por dia: ").append(d.get("freeDailySuggested") == null ? "n/a" : "R$ " + d.get("freeDailySuggested")).append('\n');
        sb.append("Mês atual: entrada R$ ").append(d.get("monthIncome")).append(", gasto líquido R$ ").append(d.get("monthExpense")).append('\n');
        @SuppressWarnings("unchecked") List<Alert> alerts = (List<Alert>) d.get("alerts");
        if (alerts.isEmpty()) sb.append("Alertas: nenhum.\n");
        else alerts.forEach(a -> sb.append("Alerta [").append(a.level()).append("] ").append(a.title()).append(": ").append(a.text()).append('\n'));
        return sb.toString();
    }

    static String fmt(BigDecimal v) {
        return String.format(java.util.Locale.forLanguageTag("pt-BR"), "%,.2f", v);
    }
}
