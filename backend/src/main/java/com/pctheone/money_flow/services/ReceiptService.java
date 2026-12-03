package com.pctheone.money_flow.services;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.stream.Collectors;

/** Lê foto de comprovante, nota fiscal ou tela de pagamento com o Gemini e devolve um lançamento sugerido. */
@Service
public class ReceiptService {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    @Autowired
    GeminiService gemini;

    @Autowired
    CategoryService categoryService;

    /** @return mapa com valor, estabelecimento, data, categoria, tipo; ou {erro}. */
    public Map<String, Object> extract(byte[] image, String mime) {
        String categories = categoryService.listAllCategories().stream()
                .map(c -> c.getCategoryDescription()).sorted().collect(Collectors.joining(", "));
        String system = """
                Você lê comprovantes, notas fiscais, cupons e telas de pagamento (Pix, cartão, maquininha, boleto) em português do Brasil.
                Responda APENAS um JSON puro, sem markdown: {"valor": número em reais (ponto decimal), "estabelecimento": texto curto,
                "data": "AAAA-MM-DD" ou null se não aparecer, "categoria": UMA da lista abaixo, "tipo": "EXPENSE" ou "INCOME"}.
                Use o valor total pago. Se a imagem não for um comprovante legível, responda {"erro": "motivo curto"}.
                Categorias: %s
                """.formatted(categories);
        String raw = gemini.generateFromMedia(system, image, mime);
        String json = raw.replaceAll("(?s)^```(?:json)?\s*|\s*```$", "").trim();
        Map<String, Object> out = new LinkedHashMap<>();
        try {
            JsonNode n = MAPPER.readTree(json);
            if (n.has("erro")) {
                out.put("erro", n.path("erro").asString("Não consegui ler o comprovante."));
                return out;
            }
            double value = n.path("valor").asDouble(0);
            if (value <= 0) {
                out.put("erro", "Não encontrei o valor no comprovante.");
                return out;
            }
            out.put("valor", value);
            out.put("estabelecimento", n.path("estabelecimento").asString("").trim());
            out.put("categoria", n.path("categoria").asString("").trim());
            out.put("tipo", "INCOME".equals(n.path("tipo").asString("")) ? "INCOME" : "EXPENSE");
            String date = n.path("data").asString("");
            try {
                LocalDate d = LocalDate.parse(date);
                out.put("data", d.isAfter(LocalDate.now()) ? null : d.toString());
            } catch (RuntimeException e) {
                out.put("data", null);
            }
        } catch (RuntimeException e) {
            out.clear();
            out.put("erro", "Não consegui ler o comprovante. Tente uma foto mais nítida.");
        }
        return out;
    }
}
