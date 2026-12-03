package com.pctheone.money_flow.services;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

/**
 * Dados de mercado em tempo (quase) real para a IA pesquisar antes de comentar investimentos: câmbio e cripto (AwesomeAPI),
 * juros e inflação do Brasil (Banco Central) e ações/fundos/índices (Yahoo Finance, com variação de 30 dias e 6 meses).
 * Sem chave de API; o resultado fica 5 minutos em cache.
 */
@Service
public class MarketService {

    private static final Logger log = LoggerFactory.getLogger(MarketService.class);
    private static final List<String> DEFAULT_ASSETS = List.of("^BVSP", "IVVB11.SA", "BOVA11.SA", "PETR4.SA", "VALE3.SA", "ITUB4.SA", "BTC-USD", "ETH-USD", "GC=F");

    @Autowired
    CacheService cache;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    private final ObjectMapper mapper = new ObjectMapper();

    /** Visão geral do mercado agora: câmbio, cripto, juros/inflação e alguns ativos de referência. */
    public Map<String, Object> overview() {
        String cached = cache.get("market:overview");
        if (cached != null) {
            try {
                return mapper.readValue(cached, new tools.jackson.core.type.TypeReference<LinkedHashMap<String, Object>>() {});
            } catch (RuntimeException ignored) {
                // cache ilegível: busca de novo
            }
        }
        CompletableFuture<Object> fx = CompletableFuture.supplyAsync(this::fx);
        CompletableFuture<Object> rates = CompletableFuture.supplyAsync(this::brazilRates);
        List<CompletableFuture<Object>> assets = DEFAULT_ASSETS.stream().map(s -> CompletableFuture.supplyAsync(() -> (Object) asset(s))).toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("consultado_em", java.time.ZonedDateTime.now(InsightsService.ZONE).toString());
        out.put("cambio_e_cripto_em_reais", fx.join());
        out.put("juros_e_inflacao_brasil", rates.join());
        List<Object> list = new ArrayList<>();
        assets.forEach(a -> list.add(a.join()));
        out.put("ativos", list);
        out.put("aviso", "Dados públicos com possível atraso de minutos. Rentabilidade passada não garante resultado futuro.");
        try {
            cache.put("market:overview", mapper.writeValueAsString(out), Duration.ofMinutes(5));
        } catch (RuntimeException ignored) {
            // sem cache
        }
        return out;
    }

    /** Cotação e variação de qualquer ativo do Yahoo Finance (ex.: PETR4.SA, AAPL, BTC-USD, EURBRL=X). */
    public Map<String, Object> asset(String symbol) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ativo", symbol);
        try {
            JsonNode root = get("https://query1.finance.yahoo.com/v8/finance/chart/"
                    + java.net.URLEncoder.encode(symbol, java.nio.charset.StandardCharsets.UTF_8) + "?range=6mo&interval=1d");
            JsonNode result = root.path("chart").path("result").path(0);
            if (result.isMissingNode() || result.isNull()) {
                out.put("erro", "ativo não encontrado");
                return out;
            }
            List<Double> closes = new ArrayList<>();
            for (JsonNode c : result.path("indicators").path("quote").path(0).path("close")) if (c.isNumber()) closes.add(c.asDouble());
            JsonNode meta = result.path("meta");
            double price = meta.path("regularMarketPrice").asDouble(closes.isEmpty() ? 0 : closes.get(closes.size() - 1));
            out.put("nome", meta.path("longName").asString(meta.path("shortName").asString(symbol)));
            out.put("preco", round(price));
            out.put("moeda", meta.path("currency").asString(""));
            if (closes.size() > 22) out.put("variacao_30d_pct", round((price / closes.get(closes.size() - 22) - 1) * 100));
            if (closes.size() > 2) out.put("variacao_6m_pct", round((price / closes.get(0) - 1) * 100));
            if (!closes.isEmpty()) {
                out.put("minima_6m", round(closes.stream().min(Double::compare).get()));
                out.put("maxima_6m", round(closes.stream().max(Double::compare).get()));
            }
        } catch (RuntimeException e) {
            log.warn("Cotação de {} falhou: {}", symbol, e.getMessage());
            out.put("erro", "sem resposta agora");
        }
        return out;
    }

    /** Manchetes recentes sobre um tema (Google Notícias, em português): título, veículo e data. Não lê o texto das matérias. */
    public List<Map<String, Object>> news(String topic, int limit) {
        String q = topic == null || topic.isBlank() ? "mercado financeiro" : topic.trim();
        String key = "market:news:" + q.toLowerCase();
        List<Map<String, Object>> out = new ArrayList<>();
        try {
            String cached = cache.get(key);
            if (cached != null) return mapper.readValue(cached, new tools.jackson.core.type.TypeReference<List<Map<String, Object>>>() {});
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create("https://news.google.com/rss/search?hl=pt-BR&gl=BR&ceid=BR:pt-419&q="
                            + java.net.URLEncoder.encode(q + " when:7d", java.nio.charset.StandardCharsets.UTF_8)))
                    .timeout(Duration.ofSeconds(12)).header("User-Agent", "Mozilla/5.0").GET().build();
            HttpResponse<String> r = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (r.statusCode() != 200) throw new IllegalStateException("HTTP " + r.statusCode());
            var f = javax.xml.parsers.DocumentBuilderFactory.newInstance();
            f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            var doc = f.newDocumentBuilder().parse(new java.io.ByteArrayInputStream(r.body().getBytes(java.nio.charset.StandardCharsets.UTF_8)));
            var items = doc.getElementsByTagName("item");
            for (int i = 0; i < items.getLength() && out.size() < Math.max(1, Math.min(limit, 12)); i++) {
                var item = (org.w3c.dom.Element) items.item(i);
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("titulo", text(item, "title"));
                m.put("veiculo", text(item, "source"));
                m.put("publicado", text(item, "pubDate"));
                out.add(m);
            }
            cache.put(key, mapper.writeValueAsString(out), Duration.ofMinutes(15));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Exception e) {
            log.warn("Notícias sobre '{}' falharam: {}", q, e.getMessage());
            Map<String, Object> err = new LinkedHashMap<>();
            err.put("erro", "sem notícias agora");
            return List.of(err);
        }
        return out;
    }

    private static String text(org.w3c.dom.Element e, String tag) {
        var n = e.getElementsByTagName(tag);
        return n.getLength() == 0 ? "" : n.item(0).getTextContent().trim();
    }

    private Object fx() {
        Map<String, Object> out = new LinkedHashMap<>();
        try {
            JsonNode root = get("https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,BTC-BRL,ETH-BRL");
            root.properties().forEach(e -> {
                JsonNode v = e.getValue();
                Map<String, Object> q = new LinkedHashMap<>();
                q.put("compra", v.path("bid").asString(""));
                q.put("variacao_dia_pct", v.path("pctChange").asString(""));
                q.put("maxima_dia", v.path("high").asString(""));
                q.put("minima_dia", v.path("low").asString(""));
                out.put(e.getKey(), q);
            });
        } catch (RuntimeException e) {
            log.warn("Câmbio falhou: {}", e.getMessage());
            out.put("erro", "sem resposta agora");
        }
        return out;
    }

    private Object brazilRates() {
        Map<String, Object> out = new LinkedHashMap<>();
        try {
            out.put("selic_meta_ao_ano_pct", bcb(432));
            double cdiDaily = Double.parseDouble(bcb(12));
            out.put("cdi_ao_ano_pct_aprox", round((Math.pow(1 + cdiDaily / 100, 252) - 1) * 100));
            out.put("ipca_12_meses_pct", bcb(13522));
        } catch (RuntimeException e) {
            log.warn("Juros do Banco Central falharam: {}", e.getMessage());
            out.put("erro", "sem resposta agora");
        }
        return out;
    }

    private String bcb(int series) {
        JsonNode arr = get("https://api.bcb.gov.br/dados/serie/bcdata.sgs." + series + "/dados/ultimos/1?formato=json");
        return arr.path(0).path("valor").asString("");
    }

    private JsonNode get(String url) {
        try {
            HttpRequest request = HttpRequest.newBuilder().uri(URI.create(url)).timeout(Duration.ofSeconds(12))
                    .header("User-Agent", "Mozilla/5.0").header("Accept", "application/json").GET().build();
            HttpResponse<String> r = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (r.statusCode() != 200) throw new IllegalStateException("HTTP " + r.statusCode());
            return mapper.readTree(r.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrompido", e);
        } catch (java.io.IOException e) {
            throw new IllegalStateException("sem conexão", e);
        }
    }

    private static double round(double v) {
        return Math.round(v * 100.0) / 100.0;
    }
}
