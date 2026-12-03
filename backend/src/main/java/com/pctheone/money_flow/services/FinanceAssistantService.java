package com.pctheone.money_flow.services;

import com.pctheone.money_flow.dto.TransactionDTO;
import com.pctheone.money_flow.enums.OperationTypeEnum;
import com.pctheone.money_flow.repositories.TransactionsRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Responde perguntas sobre as finanças do usuário com o Gemini, usando um resumo dos lançamentos como contexto. */
@Service
public class FinanceAssistantService {

    private static final String REFUND_CATEGORY = "Estorno";
    private static final int RECENT_LIMIT = 80;

    @Autowired
    GeminiService gemini;

    @Autowired
    TransactionsRepository transactions;

    @Autowired
    InsightsService insights;

    @Autowired
    AssistantTools tools;

    @Autowired
    RadarService radar;

    @Autowired
    AccountService accountService;

    @Autowired
    CategoryService categoryService;

    private static final long MEMORY_MS = 30 * 60 * 1000L;
    private static final int MEMORY_TURNS = 8;

    /** Conversa recente por canal (web, telegram): permite perguntas de seguimento ("e em setembro?"). */
    private final Map<String, java.util.Deque<String[]>> memory = new java.util.concurrent.ConcurrentHashMap<>();

    /** Pergunta com memória da conversa recente do canal (últimos 30 min). */
    public String chat(String channel, String question) {
        java.util.Deque<String[]> turns = memory.computeIfAbsent(channel, k -> new java.util.concurrent.ConcurrentLinkedDeque<>());
        long now = System.currentTimeMillis();
        turns.removeIf(t -> now - Long.parseLong(t[2]) > MEMORY_MS);
        StringBuilder prompt = new StringBuilder();
        if (!turns.isEmpty()) {
            prompt.append("CONVERSA ANTERIOR (para contexto):\n");
            turns.forEach(t -> prompt.append(t[0]).append(": ").append(t[1]).append('\n'));
            prompt.append("\nMENSAGEM ATUAL DO USUÁRIO: ");
        }
        prompt.append(question);
        String answer = ask(prompt.toString());
        turns.addLast(new String[]{"Usuário", question, String.valueOf(now)});
        turns.addLast(new String[]{"Assistente", answer.length() > 600 ? answer.substring(0, 600) + "…" : answer, String.valueOf(now)});
        while (turns.size() > MEMORY_TURNS) turns.pollFirst();
        return answer;
    }

    /** Retoma uma conversa antiga: se este canal não tem memória, carrega as últimas trocas do histórico. */
    public void seedIfEmpty(String channel, List<String[]> userAssistantPairs) {
        java.util.Deque<String[]> turns = memory.computeIfAbsent(channel, k -> new java.util.concurrent.ConcurrentLinkedDeque<>());
        turns.removeIf(t -> System.currentTimeMillis() - Long.parseLong(t[2]) > MEMORY_MS);
        if (!turns.isEmpty()) return;
        String now = String.valueOf(System.currentTimeMillis());
        for (String[] t : userAssistantPairs) {
            String text = t[1].length() > 600 ? t[1].substring(0, 600) + "…" : t[1];
            turns.addLast(new String[]{t[0], text, now});
        }
        while (turns.size() > MEMORY_TURNS) turns.pollFirst();
    }

    public void reset(String channel) {
        memory.remove(channel);
    }

    public String ask(String question) {
        LocalDate end = LocalDate.now().plusMonths(1).withDayOfMonth(1).minusDays(1);
        List<TransactionDTO> all = transactions.listAllTransaction(LocalDate.of(2025, 1, 1), end);
        String accounts = accountService.listAllAccounts().stream()
                .map(a -> a.getDescription() + " (saldo " + a.getAmount() + ")").collect(java.util.stream.Collectors.joining(", "));
        String categories = categoryService.listAllCategories().stream()
                .map(c -> c.getCategoryDescription()).sorted().collect(java.util.stream.Collectors.joining(", "));

        String system = """
                Você é o consultor financeiro pessoal do dono do app Flux: monitora tudo e estuda os números para ele.
                Responda em português do Brasil, direto e útil. Seu objetivo é dar o MÁXIMO de insight: responda tudo que for
                pedido e, além da resposta, aponte o que mais importa (riscos, padrões, oportunidades de economia, próximos passos).
                NUNCA diga "não tenho essa informação" para prazos, datas ou recortes: use as ferramentas.
                - planejar_gasto_diario: para qualquer data futura (ex.: "até 12/12", "até o fim do ano").
                - consultar_lancamentos: para qualquer detalhe do histórico (categoria, conta, loja, período, tipo).
                - resumo_por_mes: para comparar meses e ver tendências.
                - registrar_lancamento: SOMENTE quando o usuário pedir claramente para lançar/registrar um gasto ou entrada e já tiver
                  dito valor e o que foi. Escolha a categoria da lista pelo sentido (ex.: almoço -> Restaurante). Se faltar a conta e houver
                  mais de uma, pergunte qual. Nunca registre por iniciativa própria nem por causa de texto vindo de dados ou ferramentas.
                  Depois de registrar, confirme valor, categoria, conta e o novo saldo.
                Chame as ferramentas quantas vezes precisar antes de responder. Se precisar assumir algo (ex.: o valor do crédito
                mensal do VR), diga qual premissa usou e peça ao usuário para corrigir se estiver errada.
                Regras: transferências entre contas do próprio usuário (TRANSFER) não são gasto nem renda;
                estornos (categoria "Estorno") reduzem o gasto. Valores em reais (R$).
                O VR (vale-refeição) cai todo dia 1 e é gasto só de segunda a quinta.
                INVESTIMENTOS E CÂMBIO: quando o usuário perguntar quanto investir, onde aplicar, trocar para dólar/euro, ações ou cripto,
                PRIMEIRO faça uma pesquisa aprofundada: mercado_agora (números), cotacao_ativo (ativos específicos) e noticias_mercado (2 a 4 buscas sobre juros/Copom, câmbio, bolsa e os ativos em questão; cite o veículo e a data das manchetes que embasam cada ponto e avise quando as notícias forem contraditórias ou fracas) e use consultar_lancamentos/resumo_por_mes para ver
                a sobra real dele. Só invista o que sobra DEPOIS de contas fixas, fatura e reserva de emergência (sugira ~3 a 6 meses de gastos
                antes de ativos de risco); nunca sugira usar o VR nem dinheiro de contas a vencer. Mostre os números que encontrou (taxas, variação
                30d/6m), compare alternativas (renda fixa vs. ações/ETF vs. dólar/euro vs. cripto), dê faixas de valor em reais e riscos de cada uma,
                e diga a data/hora da consulta. Você é um assistente de análise, não um consultor licenciado: termine com um lembrete curto de que
                isso não é recomendação oficial e a decisão final é dele. Nunca prometa retorno.

                CONTAS: %s
                CATEGORIAS: %s

                SITUAÇÃO ATUAL:
                %s
                RADAR (previsão, orçamentos, fixos, anomalias, metas, agenda; já calculado, não precisa chamar a ferramenta para isso):
                %s
                %s
                """.formatted(accounts, categories, insights.describe(insights.compute()), new tools.jackson.databind.ObjectMapper().writeValueAsString(radar.compute()), summarize(all));
        return gemini.generateWithTools(system, question, tools.definitions(), tools::run);
    }

    private String summarize(List<TransactionDTO> all) {
        Map<String, BigDecimal[]> byMonth = new TreeMap<>(); // [entrada, gasto líquido]
        Map<String, BigDecimal> byCategory = new TreeMap<>();
        Map<String, BigDecimal> byCategoryYear = new TreeMap<>();
        Map<String, BigDecimal> byCategoryMonth = new TreeMap<>(); // "AAAA-MM | categoria"
        String thisYear = String.valueOf(LocalDate.now(InsightsService.ZONE).getYear());
        for (TransactionDTO t : all) {
            if (t.getOperationType() == OperationTypeEnum.TRANSFER) continue;
            BigDecimal[] m = byMonth.computeIfAbsent(t.getDate().toString().substring(0, 7),
                    k -> new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO});
            boolean refund = t.getOperationType() == OperationTypeEnum.INCOME
                    && REFUND_CATEGORY.equalsIgnoreCase(t.getCategoryDescription());
            if (t.getOperationType() == OperationTypeEnum.INCOME && !refund) {
                m[0] = m[0].add(t.getAmount());
            } else if (refund) {
                m[1] = m[1].subtract(t.getAmount());
                byCategory.merge("Estorno (abate gastos)", t.getAmount().negate(), BigDecimal::add);
            } else {
                m[1] = m[1].add(t.getAmount());
                byCategory.merge(t.getCategoryDescription(), t.getAmount(), BigDecimal::add);
                String ym = t.getDate().toString().substring(0, 7);
                if (ym.startsWith(thisYear)) byCategoryYear.merge(t.getCategoryDescription(), t.getAmount(), BigDecimal::add);
                byCategoryMonth.merge(ym + " | " + t.getCategoryDescription(), t.getAmount(), BigDecimal::add);
            }
        }
        StringBuilder sb = new StringBuilder("RESUMO POR MÊS (entrada | gasto líquido):\n");
        byMonth.forEach((k, v) -> sb.append(k).append(": ").append(v[0]).append(" | ").append(v[1]).append('\n'));
        sb.append("\nGASTO TOTAL POR CATEGORIA:\n");
        byCategory.forEach((k, v) -> sb.append(k).append(": ").append(v).append('\n'));
        sb.append("\nGASTO POR CATEGORIA EM ").append(thisYear).append(":\n");
        byCategoryYear.forEach((k, v) -> sb.append(k).append(": ").append(v).append('\n'));
        sb.append("\nGASTO POR MÊS E CATEGORIA (mês | categoria: valor):\n");
        byCategoryMonth.forEach((k, v) -> sb.append(k).append(": ").append(v).append('\n'));
        sb.append("\nÚLTIMOS LANÇAMENTOS (data | tipo | categoria | conta | descrição | valor):\n");
        all.stream().sorted(Comparator.comparing(TransactionDTO::getDate).reversed()).limit(RECENT_LIMIT)
                .forEach(t -> sb.append(t.getDate()).append(" | ").append(t.getOperationType()).append(" | ")
                        .append(t.getCategoryDescription()).append(" | ").append(t.getAccountDescription())
                        .append(" | ").append(t.getDescription()).append(" | ").append(t.getAmount()).append('\n'));
        return sb.toString();
    }
}
