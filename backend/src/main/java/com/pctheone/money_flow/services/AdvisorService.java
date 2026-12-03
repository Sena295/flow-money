package com.pctheone.money_flow.services;

import com.pctheone.money_flow.entities.OwnerEntity;
import com.pctheone.money_flow.repositories.OwnerRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** A IA do Flux: dica do dia (Gemini sobre os números do InsightsService) e avisos proativos no Telegram. */
@Service
public class AdvisorService {

    private static final Logger log = LoggerFactory.getLogger(AdvisorService.class);
    private static final long CACHE_MS = 3 * 60 * 60 * 1000L;

    @Autowired
    InsightsService insights;

    @Autowired
    GeminiService gemini;

    @Autowired
    OwnerRepository ownerRepository;

    @Autowired
    TelegramBotServices telegram;

    @Autowired
    FinanceAssistantService assistant;

    @Autowired
    org.springframework.jdbc.core.JdbcTemplate jdbc;

    private String cachedKey;
    private String cachedAdvice;
    private long cachedAt;
    private final Set<String> sentAlerts = new HashSet<>();
    private LocalDate sentAlertsDay;

    /** Texto curto de conselho; null se a IA não estiver configurada ou falhar (os números continuam valendo). */
    public synchronized String advice() {
        if (!gemini.isConfigured()) return null;
        String facts = insights.describe(insights.compute());
        long now = System.currentTimeMillis();
        if (facts.equals(cachedKey) && now - cachedAt < CACHE_MS) return cachedAdvice;
        try {
            String system = """
                    Você é o consultor financeiro do app Flux, falando com o dono, em português do Brasil, tom direto e amigável.
                    O VR cai todo dia 1 e só é gasto de segunda a quinta. Com os dados abaixo, escreva no máximo 4 tópicos curtos
                    (começando com "•"): o gasto diário recomendado hoje, o principal risco do mês e 1 ou 2 ações práticas.
                    Não invente números: use apenas os dados.
                    """;
            cachedAdvice = gemini.generate(system, facts);
            cachedKey = facts;
            cachedAt = now;
            return cachedAdvice;
        } catch (IllegalStateException e) {
            log.warn("Dica da IA indisponível: {}", e.getMessage());
            return null;
        }
    }

    /** Mensagem do aviso diário / do comando /hoje. */
    public String briefing() {
        Map<String, Object> d = insights.compute();
        StringBuilder sb = new StringBuilder("Flux — resumo de hoje (" + d.get("today") + ")\n\n");
        Object daily = d.get("vrDailySuggested");
        if (Boolean.TRUE.equals(d.get("isSpendingDay")) && daily != null) {
            sb.append("Hoje no VR você pode gastar até R$ ").append(daily).append(" (saldo R$ ").append(d.get("vrBalance"))
                    .append(", ").append(d.get("vrSpendingDaysLeft")).append(" dias de gasto até o dia 1).\n");
        } else {
            sb.append("Hoje não é dia de gasto do VR (seg–qui). Saldo R$ ").append(d.get("vrBalance"))
                    .append("; ").append(d.get("vrSpendingDaysLeft")).append(" dias de gasto restantes");
            if (daily != null) sb.append(", ≈ R$ ").append(daily).append(" por dia");
            sb.append(".\n");
        }
        sb.append("Dinheiro livre: R$ ").append(d.get("freeBalance")).append(" (próximo crédito do VR em ").append(d.get("nextBenefitDate")).append(").\n");
        @SuppressWarnings("unchecked") List<InsightsService.Alert> alerts = (List<InsightsService.Alert>) d.get("alerts");
        for (InsightsService.Alert a : alerts) sb.append("\n").append(a.level().equals("danger") ? "🚨 " : "⚠️ ").append(a.title()).append(": ").append(a.text());
        String tip = advice();
        if (tip != null) sb.append("\n\n").append(tip);
        return sb.toString();
    }

    private Long chatId() {
        return ownerRepository.findById(1).map(OwnerEntity::getTelegramChatId).orElse(null);
    }

    public boolean sendBriefing() {
        Long chat = chatId();
        if (chat == null) return false;
        telegram.sendReply(chat, briefing());
        return true;
    }

    @Scheduled(cron = "0 0 8 * * *", zone = "America/Sao_Paulo")
    void morningBriefing() {
        try {
            sendBriefing();
        } catch (RuntimeException e) {
            log.warn("Aviso diário falhou: {}", e.getMessage());
        }
    }

    /** Domingo à noite: a IA estuda a semana e o mês (usa as ferramentas de consulta) e manda o relatório. */
    @Scheduled(cron = "0 0 19 * * SUN", zone = "America/Sao_Paulo")
    void weeklyStudy() {
        try {
            Long chat = chatId();
            if (chat == null || !gemini.isConfigured()) return;
            String report = assistant.ask("Faça o estudo semanal das minhas finanças: como foi a semana e o mês até agora, "
                    + "comparação com os meses anteriores, categorias que mais pesaram, padrões e riscos, quanto posso gastar por dia "
                    + "até o próximo crédito do VR e até o fim do mês seguinte, e 3 ações práticas para a próxima semana. "
                    + "Seja objetivo (máximo 15 linhas).");
            telegram.sendReply(chat, "Estudo da semana\n\n" + report);
        } catch (RuntimeException e) {
            log.warn("Estudo semanal falhou: {}", e.getMessage());
        }
    }

    // ---------------------------------------------------------------- disponibilidade

    /** A cada minuto registra que o servidor está vivo (no banco, que sobrevive a reinício e queda de energia). */
    @Scheduled(fixedRate = 60_000, initialDelay = 30_000)
    void heartbeat() {
        try {
            jdbc.update("""
                    INSERT INTO app_setting (owner_id, setting_key, setting_value) VALUES (1, 'heartbeat', ?)
                    ON CONFLICT (owner_id, setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value""",
                    String.valueOf(System.currentTimeMillis()));
        } catch (RuntimeException e) {
            log.warn("Heartbeat falhou: {}", e.getMessage());
        }
    }

    /** Ao subir: se o último sinal de vida é bem antigo, o servidor ficou fora do ar; avisa quanto tempo. */
    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    void announceStart() {
        new Thread(() -> {
            try {
                Thread.sleep(20_000); // espera o Telegram e o banco ficarem prontos
                java.util.List<String> rows = jdbc.queryForList(
                        "SELECT setting_value FROM app_setting WHERE owner_id = 1 AND setting_key = 'heartbeat'", String.class);
                Long chat = chatId();
                if (chat == null || rows.isEmpty()) return;
                long last = Long.parseLong(rows.get(0));
                long gapMin = (System.currentTimeMillis() - last) / 60_000;
                if (gapMin < 3) return; // reinício rápido (atualização), nada a avisar
                java.time.ZoneId zone = InsightsService.ZONE;
                java.time.format.DateTimeFormatter f = java.time.format.DateTimeFormatter.ofPattern("dd/MM HH:mm");
                telegram.sendReply(chat, "✅ Flux voltou ao ar.\nFicou fora de " + java.time.Instant.ofEpochMilli(last).atZone(zone).format(f)
                        + " até " + java.time.ZonedDateTime.now(zone).format(f) + " (" + (gapMin >= 120 ? gapMin / 60 + " h" : gapMin + " min") + ").");
            } catch (Exception e) {
                log.warn("Aviso de retorno falhou: {}", e.getMessage());
            }
        }, "announce-start").start();
    }

    /** Dia 1, 09:00: fechamento do mês que acabou e plano do novo mês (VR acabou de cair). */
    @Scheduled(cron = "0 0 9 1 * *", zone = "America/Sao_Paulo")
    void monthlyClose() {
        try {
            Long chat = chatId();
            if (chat == null || !gemini.isConfigured()) return;
            String report = assistant.ask("Faça o fechamento do mês que acabou: entradas, gastos líquidos, sobra, comparação com o mês anterior "
                    + "e com a média dos últimos 6 meses, categorias que mais pesaram, orçamentos que estouraram, metas e gastos fixos. "
                    + "Depois dê o plano do novo mês: quanto posso gastar por dia no VR e no dinheiro livre. Máximo de 18 linhas.");
            telegram.sendReply(chat, "Fechamento do mês\n\n" + report);
        } catch (RuntimeException e) {
            log.warn("Fechamento mensal falhou: {}", e.getMessage());
        }
    }

    /** De hora em hora (9h–21h): avisa uma vez por dia cada alerta novo. */
    @Scheduled(cron = "0 5 9-21 * * *", zone = "America/Sao_Paulo")
    void pushNewAlerts() {
        try {
            Long chat = chatId();
            if (chat == null) return;
            LocalDate today = LocalDate.now(InsightsService.ZONE);
            if (!today.equals(sentAlertsDay)) { sentAlerts.clear(); sentAlertsDay = today; }
            @SuppressWarnings("unchecked") List<InsightsService.Alert> alerts = (List<InsightsService.Alert>) insights.compute().get("alerts");
            for (InsightsService.Alert a : alerts) {
                if (a.level().equals("info") || !sentAlerts.add(a.title())) continue;
                telegram.sendReply(chat, (a.level().equals("danger") ? "🚨 " : "⚠️ ") + a.title() + "\n" + a.text());
            }
        } catch (RuntimeException e) {
            log.warn("Verificação de alertas falhou: {}", e.getMessage());
        }
    }
}
