package com.pctheone.money_flow.controllers;

import com.pctheone.money_flow.dto.AccountDTO;
import com.pctheone.money_flow.services.AccountService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/accounts")
public class AccountController {

    @Autowired
    AccountService accountService;

    @GetMapping
    ResponseEntity<List<AccountDTO>> accountList(){
        return ResponseEntity.ok(accountService.listAllAccounts());
    }

    @PutMapping("/{accountId}/balance")
    ResponseEntity<Map<String, String>> updateBalance(@PathVariable Integer accountId, @RequestBody Map<String, Object> request) {
        BigDecimal balance;
        try {
            balance = new BigDecimal(String.valueOf(request.get("balance"))).setScale(2, java.math.RoundingMode.HALF_UP);
        } catch (RuntimeException ex) {
            return ResponseEntity.badRequest().body(Map.of("message", "Saldo inválido."));
        }
        if (!accountService.updateBalance(accountId, balance)) {
            return ResponseEntity.status(404).body(Map.of("message", "Conta não encontrada."));
        }
        return ResponseEntity.ok(Map.of("message", "Saldo atualizado."));
    }

    @DeleteMapping("/{accountId}")
    ResponseEntity<String> deleteAccount(@PathVariable Integer accountId) {
        return ResponseEntity.ok(accountService.deleteAccount(accountId));
    }

}
