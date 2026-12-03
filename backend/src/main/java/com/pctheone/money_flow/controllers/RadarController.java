package com.pctheone.money_flow.controllers;

import com.pctheone.money_flow.dto.CategoryDTO;
import com.pctheone.money_flow.services.CategoryService;
import com.pctheone.money_flow.services.RadarService;
import com.pctheone.money_flow.services.SettingsService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Central de monitoramento: radar, configurações (VR, orçamentos, metas) e categorias. */
@RestController
@RequestMapping("/api")
public class RadarController {

    @Autowired
    RadarService radar;

    @Autowired
    SettingsService settings;

    @Autowired
    CategoryService categories;

    @GetMapping("/radar")
    public Map<String, Object> radar() {
        return radar.compute();
    }

    @GetMapping("/categories")
    public List<String> categories() {
        return categories.listAllCategories().stream().map(CategoryDTO::getCategoryDescription).sorted().toList();
    }

    @GetMapping("/settings")
    public Map<String, Object> settings() {
        return settings.all();
    }

    /** Atualização parcial: só os campos enviados mudam (vrCredit, budgets, goals). */
    @PutMapping("/settings")
    public ResponseEntity<Object> update(@RequestBody JsonNode body) {
        try {
            if (body.has("vrCredit")) {
                JsonNode v = body.get("vrCredit");
                settings.setVrCredit(v.isNull() ? null : BigDecimal.valueOf(v.asDouble()));
            }
            if (body.has("budgets")) {
                Map<String, BigDecimal> b = new LinkedHashMap<>();
                body.get("budgets").properties().forEach(e -> b.put(e.getKey(), BigDecimal.valueOf(e.getValue().asDouble())));
                settings.replaceBudgets(b);
            }
            if (body.has("goals")) settings.replaceGoals(body.get("goals"));
        } catch (RuntimeException e) {
            return ResponseEntity.badRequest().body(Map.of("message", "Dados inválidos: confira valores e datas."));
        }
        return ResponseEntity.ok(settings.all());
    }
}
