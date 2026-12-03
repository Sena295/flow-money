package com.pctheone.money_flow.services;

import com.pctheone.money_flow.dto.AccountDTO;
import com.pctheone.money_flow.dto.TransactionDTO;
import com.pctheone.money_flow.enums.OperationTypeEnum;
import com.pctheone.money_flow.repositories.TransactionsRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Ferramentas que a IA chama para responder qualquer pergunta: cálculos de planejamento para qualquer prazo e
 * consultas aos lançamentos (todas as contas, inclusive o VR). Tudo calculado aqui, não pelo modelo.
 */
@Component
public class AssistantTools {

    private static final String REFUND_CATEGORY = "Estorno";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    @Autowired
    AccountService accountService;

    @Autowired
    TransactionsRepository transactions;

    @Autowired
    InsightsService insights;

    @Autowired
    LedgerService ledger;

    @Autowired
    RadarService radar;

    @Autowired
    SettingsService settings;

    @Autowired
    MarketService market;

    @Autowired
    TransactionsService transactionsService;

    public List<GeminiService.Tool> definitions() {
        return List.of(
                new GeminiService.Tool("mercado_agora",
                        "PESQUISA em tempo real: dólar, euro, bitcoin, ethereum em reais, Selic, CDI, IPCA, Ibovespa, ETFs (IVVB11, BOVA11), "
                                + "ações de referência, ouro, com variação de 30 dias e 6 meses. Use SEMPRE antes de comentar investimentos, câmbio ou cripto.",
                        schema(Map.of("foco", "string|Opcional: o que o usuário quer saber (ex.: dólar, renda fixa, cripto)"), List.of())),
                new GeminiService.Tool("noticias_mercado",
                        "Manchetes recentes (últimos 7 dias, com veículo e data) sobre um tema: economia, juros, dólar, bolsa, uma empresa, "
                                + "uma cripto, setor. Use junto com mercado_agora para a pesquisa aprofundada antes de sugerir investimentos; "
                                + "chame mais de uma vez com temas diferentes (ex.: 'Selic Copom', 'dólar hoje', 'Petrobras', 'bitcoin').",
                        schema(Map.of("tema", "string|Assunto da busca, em português", "quantidade", "integer|Quantas manchetes, padrão 8 (opcional)"), List.of("tema"))),
                new GeminiService.Tool("cotacao_ativo",
                        "Cotação e variação (30 dias e 6 meses) de um ativo específico no Yahoo Finance. Exemplos: PETR4.SA, WEGE3.SA, AAPL, "
                                + "BTC-USD, SOL-USD, EURBRL=X, USDBRL=X, ^GSPC. Ações da B3 levam .SA no fim.",
                        schema(Map.of("simbolo", "string|Código do ativo no Yahoo Finance"), List.of("simbolo"))),
                new GeminiService.Tool("planejar_gasto_diario",
                        "Calcula quanto pode gastar por dia até uma data (VR seg-qui com créditos no dia 1 de cada mês, e dinheiro livre por dia corrido). "
                                + "Use SEMPRE que a pergunta envolver um prazo ou data futura (ex.: até 12/12, até o fim do ano).",
                        schema(Map.of(
                                "ate", "string|Data final inclusiva, AAAA-MM-DD",
                                "credito_vr_mensal", "number|Valor do crédito mensal do VR, se o usuário informou (opcional)"), List.of("ate"))),
                new GeminiService.Tool("consultar_lancamentos",
                        "Lista e soma lançamentos de TODAS as contas (inclusive VR) em um período, com filtros opcionais. "
                                + "Use para perguntas sobre gastos/entradas específicos, categorias, contas, estabelecimentos ou datas passadas.",
                        schema(Map.of(
                                "inicio", "string|AAAA-MM-DD",
                                "fim", "string|AAAA-MM-DD",
                                "categoria", "string|Nome (ou parte) da categoria (opcional)",
                                "conta", "string|Nome (ou parte) da conta (opcional)",
                                "tipo", "string|EXPENSE, INCOME ou TRANSFER (opcional)",
                                "busca", "string|Texto na descrição (opcional)",
                                "limite", "integer|Máximo de linhas devolvidas, padrão 40 (opcional)"), List.of("inicio", "fim"))),
                new GeminiService.Tool("resumo_por_mes",
                        "Entradas, gasto líquido, sobra e maiores categorias de gasto, mês a mês, em um período. Transferências entre contas próprias não contam.",
                        schema(Map.of("inicio", "string|AAAA-MM-DD", "fim", "string|AAAA-MM-DD"), List.of("inicio", "fim"))),
                new GeminiService.Tool("registrar_lancamento",
                        "Registra um gasto ou entrada de verdade e atualiza o saldo da conta. Só use quando o usuário pedir claramente para lançar/registrar "
                                + "e tiver informado valor e o que foi. A conta deve ser uma das contas existentes.",
                        schema(Map.of("tipo", "string|EXPENSE (gasto) ou INCOME (entrada)", "valor", "number|Valor em reais",
                                "descricao", "string|O que foi (ex.: Almoço)", "categoria", "string|Uma das categorias existentes",
                                "conta", "string|Nome de uma das contas existentes", "data", "string|AAAA-MM-DD, padrão hoje (opcional)"),
                                List.of("tipo", "valor", "descricao", "categoria", "conta"))),
                new GeminiService.Tool("radar_geral",
                        "Visão geral de monitoramento: previsão do saldo até o fim do mês, orçamentos por categoria, assinaturas e gastos fixos, "
                                + "lançamentos fora do padrão, maiores gastos dos últimos 30 dias, metas e agenda dos próximos 14 dias.",
                        schema(Map.of(), List.of())),
                new GeminiService.Tool("definir_credito_vr",
                        "Salva o valor que o VR credita todo dia 1 (use quando o usuário informar). Passe 0 para apagar.",
                        schema(Map.of("valor", "number|Valor mensal em reais"), List.of("valor"))),
                new GeminiService.Tool("definir_orcamento",
                        "Define (ou remove, com limite 0) o orçamento mensal de uma categoria, quando o usuário pedir.",
                        schema(Map.of("categoria", "string|Nome exato da categoria", "limite", "number|Limite mensal em reais"), List.of("categoria", "limite"))),
                new GeminiService.Tool("definir_meta",
                        "Cria uma meta de economia quando o usuário pedir.",
                        schema(Map.of("nome", "string|Nome da meta", "valor_alvo", "number|Quanto quer juntar",
                                "valor_guardado", "number|Quanto já tem (opcional)", "prazo", "string|AAAA-MM-DD (opcional)"), List.of("nome", "valor_alvo"))));
    }

    public Object run(String name, JsonNode args) {
        try {
            return switch (name) {
                case "planejar_gasto_diario" -> plan(date(args, "ate"), args.path("credito_vr_mensal"));
                case "consultar_lancamentos" -> query(args);
                case "resumo_por_mes" -> monthly(date(args, "inicio"), date(args, "fim"));
                case "radar_geral" -> radar.compute();
                case "mercado_agora" -> market.overview();
                case "noticias_mercado" -> market.news(args.path("tema").asString(""), args.path("quantidade").asInt(8));
                case "cotacao_ativo" -> market.asset(args.path("simbolo").asString("").trim());
                case "registrar_lancamento" -> register(args);
                case "definir_credito_vr" -> {
                    settings.setVrCredit(BigDecimal.valueOf(args.path("valor").asDouble()));
                    yield Map.of("ok", true, "credito_vr_mensal", String.valueOf(settings.vrCredit()));
                }
                case "definir_orcamento" -> {
                    settings.setBudget(args.path("categoria").asString("").trim(), BigDecimal.valueOf(args.path("limite").asDouble()));
                    yield Map.of("ok", true, "orcamentos", settings.budgets());
                }
                case "definir_meta" -> {
                    var goals = settings.goals();
                    var g = goals.addObject();
                    g.put("name", args.path("nome").asString(""));
                    g.put("target", args.path("valor_alvo").asDouble());
                    g.put("saved", args.path("valor_guardado").asDouble(0));
                    if (!args.path("prazo").asString("").isBlank()) g.put("deadline", args.path("prazo").asString());
                    settings.replaceGoals(goals);
                    yield Map.of("ok", true, "metas", settings.goals().size());
                }
                default -> Map.of("erro", "ferramenta desconhecida: " + name);
            };
        } catch (java.time.format.DateTimeParseException e) {
            return Map.of("erro", "data inválida; use AAAA-MM-DD");
        }
    }

    // ---------------------------------------------------------------- planejamento

    private Object plan(LocalDate until, JsonNode creditArg) {
        LocalDate today = LocalDate.now(InsightsService.ZONE);
        if (until.isBefore(today)) return Map.of("erro", "a data precisa ser hoje ou futura (hoje é " + today + ")");
        Map<String, Object> now = insights.compute();
        BigDecimal vr = (BigDecimal) now.get("vrBalance");
        BigDecimal free = (BigDecimal) now.get("freeBalance");

        BigDecimal credit;
        String creditSource;
        if (creditArg.isNumber()) {
            credit = BigDecimal.valueOf(creditArg.asDouble());
            creditSource = "informado pelo usuário";
        } else if (settings.vrCredit() != null) {
            credit = settings.vrCredit();
            creditSource = "salvo nas configurações do usuário";
        } else {
            credit = vr.add((BigDecimal) now.get("vrSpentThisMonth"));
            creditSource = "estimado: saldo do VR + gasto do VR neste mês (o VR não tem lançamentos de crédito no app)";
        }

        List<Map<String, Object>> cycles = new ArrayList<>();
        LocalDate cycleStart = today;
        BigDecimal available = vr;
        BigDecimal totalAvailable = BigDecimal.ZERO;
        int totalDays = 0;
        while (!cycleStart.isAfter(until)) {
            LocalDate nextCredit = cycleStart.withDayOfMonth(1).plusMonths(1);
            LocalDate cycleEnd = nextCredit.minusDays(1).isAfter(until) ? until : nextCredit.minusDays(1);
            int days = InsightsService.spendingDays(cycleStart, cycleEnd.plusDays(1));
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("de", cycleStart.toString());
            c.put("ate", cycleEnd.toString());
            c.put("vr_disponivel_no_ciclo", available);
            c.put("dias_de_gasto_seg_qui", days);
            c.put("vr_por_dia_de_gasto", days > 0 ? available.divide(BigDecimal.valueOf(days), 2, RoundingMode.DOWN) : null);
            cycles.add(c);
            totalAvailable = totalAvailable.add(available);
            totalDays += days;
            cycleStart = nextCredit;
            available = credit; // próximo ciclo começa com um novo crédito
        }

        long calendarDays = ChronoUnit.DAYS.between(today, until) + 1;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("hoje", today.toString());
        out.put("ate", until.toString());
        out.put("ciclos_do_vr", cycles);
        out.put("vr_total_no_periodo", totalAvailable);
        out.put("dias_de_gasto_vr_total", totalDays);
        out.put("vr_media_por_dia_de_gasto", totalDays > 0 ? totalAvailable.divide(BigDecimal.valueOf(totalDays), 2, RoundingMode.DOWN) : null);
        out.put("dinheiro_livre_saldo", free);
        out.put("dias_corridos", calendarDays);
        out.put("dinheiro_livre_por_dia", free.max(BigDecimal.ZERO).divide(BigDecimal.valueOf(calendarDays), 2, RoundingMode.DOWN));
        out.put("credito_vr_mensal_assumido", credit);
        out.put("origem_do_credito", creditSource);
        out.put("observacao", "VR é gasto de segunda a quinta; o crédito entra no dia 1 de cada mês. O dinheiro livre não recebe entradas previstas aqui.");
        return out;
    }

    // ---------------------------------------------------------------- consultas

    private List<TransactionDTO> allTransactions(LocalDate from, LocalDate to) {
        return ledger.all(from, to);
    }

    private static String norm(String s) {
        return Normalizer.normalize(s == null ? "" : s, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase();
    }

    private Object query(JsonNode args) {
        LocalDate from = date(args, "inicio");
        LocalDate to = date(args, "fim");
        String cat = norm(args.path("categoria").asString(""));
        String acc = norm(args.path("conta").asString(""));
        String type = args.path("tipo").asString("").toUpperCase();
        String text = norm(args.path("busca").asString(""));
        int limit = Math.min(Math.max(args.path("limite").asInt(40), 1), 120);

        List<TransactionDTO> rows = allTransactions(from, to).stream()
                .filter(t -> cat.isEmpty() || norm(t.getCategoryDescription()).contains(cat))
                .filter(t -> acc.isEmpty() || norm(t.getAccountDescription()).contains(acc))
                .filter(t -> type.isEmpty() || t.getOperationType().name().equals(type))
                .filter(t -> text.isEmpty() || norm(t.getDescription()).contains(text))
                .sorted(Comparator.comparing(TransactionDTO::getDate).reversed())
                .toList();

        BigDecimal income = BigDecimal.ZERO, expense = BigDecimal.ZERO, refunds = BigDecimal.ZERO, transfers = BigDecimal.ZERO;
        for (TransactionDTO t : rows) {
            boolean refund = t.getOperationType() == OperationTypeEnum.INCOME && REFUND_CATEGORY.equalsIgnoreCase(t.getCategoryDescription());
            switch (t.getOperationType()) {
                case TRANSFER -> transfers = transfers.add(t.getAmount());
                case INCOME -> { if (refund) refunds = refunds.add(t.getAmount()); else income = income.add(t.getAmount()); }
                default -> expense = expense.add(t.getAmount());
            }
        }
        List<Map<String, Object>> lines = rows.stream().limit(limit).map(t -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("data", t.getDate().toString());
            m.put("descricao", t.getDescription());
            m.put("categoria", t.getCategoryDescription());
            m.put("conta", t.getAccountDescription());
            m.put("tipo", t.getOperationType().name());
            m.put("valor", t.getAmount());
            return m;
        }).toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("quantidade", rows.size());
        out.put("entradas", income);
        out.put("saidas", expense);
        out.put("estornos", refunds);
        out.put("gasto_liquido", expense.subtract(refunds));
        out.put("transferencias_entre_contas", transfers);
        out.put("mostrando", lines.size());
        out.put("lancamentos", lines);
        return out;
    }

    private Object monthly(LocalDate from, LocalDate to) {
        Map<String, BigDecimal[]> months = new TreeMap<>(); // [entrada, saída, estorno]
        Map<String, Map<String, BigDecimal>> cats = new TreeMap<>();
        for (TransactionDTO t : allTransactions(from, to)) {
            if (t.getOperationType() == OperationTypeEnum.TRANSFER) continue;
            String ym = t.getDate().toString().substring(0, 7);
            BigDecimal[] m = months.computeIfAbsent(ym, k -> new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO});
            boolean refund = t.getOperationType() == OperationTypeEnum.INCOME && REFUND_CATEGORY.equalsIgnoreCase(t.getCategoryDescription());
            if (refund) m[2] = m[2].add(t.getAmount());
            else if (t.getOperationType() == OperationTypeEnum.INCOME) m[0] = m[0].add(t.getAmount());
            else {
                m[1] = m[1].add(t.getAmount());
                cats.computeIfAbsent(ym, k -> new TreeMap<>()).merge(t.getCategoryDescription(), t.getAmount(), BigDecimal::add);
            }
        }
        List<Map<String, Object>> out = new ArrayList<>();
        months.forEach((ym, m) -> {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("mes", ym);
            row.put("entradas", m[0]);
            BigDecimal net = m[1].subtract(m[2]);
            row.put("gasto_liquido", net);
            row.put("sobra", m[0].subtract(net));
            row.put("maiores_categorias", cats.getOrDefault(ym, Map.of()).entrySet().stream()
                    .sorted(Map.Entry.<String, BigDecimal>comparingByValue().reversed()).limit(5)
                    .collect(LinkedHashMap::new, (a, e) -> a.put(e.getKey(), e.getValue()), Map::putAll));
            out.add(row);
        });
        return Map.of("meses", out);
    }

    // ---------------------------------------------------------------- escrita

    private Object register(JsonNode args) {
        String account = norm(args.path("conta").asString(""));
        List<AccountDTO> matches = accountService.listAllAccounts().stream()
                .filter(a -> norm(a.getDescription()).equals(account) || (!account.isEmpty() && norm(a.getDescription()).contains(account))).toList();
        if (matches.size() != 1) {
            return Map.of("erro", "conta não identificada; contas existentes: "
                    + accountService.listAllAccounts().stream().map(AccountDTO::getDescription).toList());
        }
        double value = args.path("valor").asDouble(0);
        if (value <= 0) return Map.of("erro", "valor inválido");
        LocalDate date = args.path("data").asString("").isBlank() ? LocalDate.now() : LocalDate.parse(args.path("data").asString());
        if (date.isAfter(LocalDate.now().plusDays(1))) return Map.of("erro", "a data não pode ser futura");
        String description = args.path("descricao").asString("").trim();
        String category = args.path("categoria").asString("").trim();
        if (description.isEmpty() || category.isEmpty()) return Map.of("erro", "faltam descrição e categoria");
        String amount = String.format(java.util.Locale.US, "%.2f", value);
        try {
            var result = "INCOME".equalsIgnoreCase(args.path("tipo").asString(""))
                    ? transactionsService.registerIncome(1, category, matches.get(0).getAccountId(), amount, description, date)
                    : transactionsService.registerExpense(1, category, matches.get(0).getAccountId(), amount, description, date);
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("ok", true);
            out.put("conta", matches.get(0).getDescription());
            out.put("valor", result.getAmount());
            out.put("novo_saldo_da_conta", result.getNewBalance());
            return out;
        } catch (RuntimeException e) {
            return Map.of("erro", "não foi possível registrar (categoria inexistente?). Use uma das categorias existentes.");
        }
    }

    // ---------------------------------------------------------------- utilidades

    private static LocalDate date(JsonNode args, String key) {
        return LocalDate.parse(args.path(key).asString(""));
    }

    /** Esquema de parâmetros: mapa nome -> "tipo|descrição". */
    private static ObjectNode schema(Map<String, String> props, List<String> required) {
        ObjectNode root = MAPPER.createObjectNode().put("type", "OBJECT");
        ObjectNode p = root.putObject("properties");
        new TreeMap<>(props).forEach((name, spec) -> {
            String[] parts = spec.split("\\|", 2);
            p.putObject(name).put("type", parts[0].toUpperCase()).put("description", parts[1]);
        });
        var req = root.putArray("required");
        required.forEach(req::add);
        return root;
    }
}
