package com.pctheone.money_flow.controllers;

import com.pctheone.money_flow.dto.*;
import com.pctheone.money_flow.services.TransactionsService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;


@RestController
@RequestMapping("/api/transactions")
public class TransactionsController {

    private static final Logger log = LoggerFactory.getLogger(TransactionsController.class);

    @Autowired
    TransactionsService transactionsService;

    @GetMapping("/total-spent-by-category")
    public ResponseEntity<TotalAmountDTO> totalSpentByCategory(@RequestParam LocalDate startDate, @RequestParam LocalDate endDate, @RequestParam Integer categoryId){

        log.info("Total spent by category requested: startDate={}, endDate={}, categoryId={}", startDate, endDate, categoryId);
        BigDecimal result = transactionsService.totalSpentByCategoryAndTime(startDate, endDate,categoryId);
        log.info("Total spent by category processed - Amount: {}", result);
        TotalAmountDTO totalDto = new TotalAmountDTO(result);

        return ResponseEntity.ok(totalDto);
    }

    @GetMapping("/total-recurring-by-time")
    public ResponseEntity<TotalAmountDTO> totalRecurringByTime(@RequestParam LocalDate startDate, @RequestParam LocalDate endDate, @RequestParam(required = false) Integer accountId){

        log.info("Total recurring by time requested: startDate={}, endDate={}", startDate, endDate);
        BigDecimal result = transactionsService.totalRecurringByTime(startDate, endDate, accountId);
        log.info("Total recurring by time processed - Amount: {}", result);
        TotalAmountDTO totalDto = new TotalAmountDTO(result);

        return ResponseEntity.ok(totalDto);
    }

    @GetMapping("/total-income-by-time")
    public ResponseEntity<TotalAmountDTO> totalIncomeByTime(@RequestParam LocalDate startDate, @RequestParam LocalDate endDate, @RequestParam(required = false) Integer accountId){

        log.info("Total income by time requested: startDate={}, endDate={}", startDate, endDate);
        BigDecimal result = transactionsService.totalIncomeByTime(startDate, endDate, accountId);
        log.info("Total income processed - Amount: {}", result);
        TotalAmountDTO totalDto = new TotalAmountDTO(result);

        return ResponseEntity.ok(totalDto);
    }

    @GetMapping("/total-spent-by-time")
    public ResponseEntity<TotalAmountDTO> totalSpentByTime(@RequestParam LocalDate startDate, @RequestParam LocalDate endDate, @RequestParam(required = false) Integer accountId){

        log.info("Total Spent by time requested: startDate={}, endDate={}", startDate, endDate);
        BigDecimal result = transactionsService.totalSpentByTime(startDate, endDate, accountId);
        log.info("Total Spent processed - Amount: {}", result);
        TotalAmountDTO totalDto = new TotalAmountDTO(result);

        return ResponseEntity.ok(totalDto);
    }

    @GetMapping("/total-spent-ranked-by-category")
    public ResponseEntity<List<AmountAndCategoryDTO>> totalSpentByCategoryRanked(@RequestParam LocalDate startDate, @RequestParam LocalDate endDate, @RequestParam(required = false) Integer accountId){

        log.info("Total spent ranked by category requested: startDate={}, endDate={}", startDate, endDate);
        List<AmountAndCategoryDTO> result = transactionsService.totalSpentInMonthByCategoryDesc(startDate, endDate, accountId);
        log.info("Total spent ranked by category - Total spent ranked by category {}", result);

        return ResponseEntity.ok(result);
    }

    @GetMapping
    public ResponseEntity<List<TransactionDTO>> listAllTransactions(@RequestParam LocalDate startDate, @RequestParam LocalDate endDate, @RequestParam(required = false) Integer accountId){
        log.info("All transactions requested.");
        List<TransactionDTO> result = transactionsService.listAllTransactions(startDate, endDate, accountId);
        log.info("All transactions list processed successfully");
        return ResponseEntity.ok(result);
    }

    @GetMapping("/income-expense-monthly")
    public ResponseEntity<List<MonthlyIncomeExpenseDTO>> monthlyIncomeExpense(@RequestParam LocalDate startDate, @RequestParam LocalDate endDate, @RequestParam(required = false) Integer accountId){
        log.info("Monthly income expense requested: startDate={}, endDate={}, accountId={}", startDate, endDate, accountId);
        List<MonthlyIncomeExpenseDTO> result = transactionsService.monthlyIncomeExpense(startDate, endDate, accountId);
        log.info("Monthly income expense responded");
        return ResponseEntity.ok(result);
    }

    @GetMapping("/history-balance")
    public ResponseEntity<List<DailyBalanceDTO>> dailyBalance(@RequestParam LocalDate startDate, @RequestParam LocalDate endDate, @RequestParam(required = false) Integer accountId){
        log.info("Daily balance requested: startDate={}, endDate={}, accountId={}", startDate, endDate, accountId);
        List<DailyBalanceDTO> result = transactionsService.dailyBalance(startDate, endDate, accountId);
        log.info("Daily balance responded.");
        return ResponseEntity.ok(result);
    }

    @Autowired
    com.pctheone.money_flow.services.TransferService transfers;

    @DeleteMapping("/{id}")
    public ResponseEntity<String> deleteTransaction(@PathVariable Integer id) {
        // Transferência feita pelo Flux tem duas pernas: apagar uma apaga as duas e acerta os saldos.
        if (transfers.undo(id)) return ResponseEntity.ok("Transferência desfeita");
        return ResponseEntity.ok(transactionsService.deleteTransaction(id));
    }

    /** Mover dinheiro entre contas suas: {fromAccountId, toAccountId, amount, date?, note?}. Não é gasto nem entrada. */
    @PostMapping("/transfer")
    public ResponseEntity<Object> transfer(@RequestBody java.util.Map<String, Object> body) {
        try {
            Object rawDate = body.get("date");
            LocalDate date = rawDate == null || String.valueOf(rawDate).isBlank() ? null : LocalDate.parse(String.valueOf(rawDate));
            if (date != null && date.isAfter(LocalDate.now().plusDays(1))) {
                return ResponseEntity.badRequest().body(java.util.Map.of("message", "A data não pode ser futura."));
            }
            return ResponseEntity.ok(transfers.move(
                    Integer.parseInt(String.valueOf(body.get("fromAccountId"))),
                    Integer.parseInt(String.valueOf(body.get("toAccountId"))),
                    String.valueOf(body.getOrDefault("amount", "")), date, String.valueOf(body.getOrDefault("note", ""))));
        } catch (IllegalArgumentException | java.time.format.DateTimeParseException e) {
            return ResponseEntity.badRequest().body(java.util.Map.of("message", e instanceof java.time.format.DateTimeParseException ? "Data inválida." : e.getMessage()));
        }
    }


    /** Novo lançamento pelo site: {type: EXPENSE|INCOME, category, accountId, amount, description, date?}. */
    @PostMapping
    public ResponseEntity<Object> create(@RequestBody java.util.Map<String, Object> body) {
        try {
            String type = String.valueOf(body.getOrDefault("type", ""));
            String category = String.valueOf(body.getOrDefault("category", "")).trim();
            String description = String.valueOf(body.getOrDefault("description", "")).trim();
            String amount = String.valueOf(body.getOrDefault("amount", "")).trim();
            Integer accountId = Integer.valueOf(String.valueOf(body.get("accountId")));
            Object rawDate = body.get("date");
            LocalDate date = rawDate == null || String.valueOf(rawDate).isBlank() ? LocalDate.now() : LocalDate.parse(String.valueOf(rawDate));
            if (category.isEmpty() || description.isEmpty() || amount.isEmpty()) {
                return ResponseEntity.badRequest().body(java.util.Map.of("message", "Preencha categoria, descrição e valor."));
            }
            if (date.isAfter(LocalDate.now().plusDays(1))) {
                return ResponseEntity.badRequest().body(java.util.Map.of("message", "A data não pode ser futura."));
            }
            var result = "INCOME".equals(type)
                    ? transactionsService.registerIncome(1, category, accountId, amount, description, date)
                    : transactionsService.registerExpense(1, category, accountId, amount, description, date);
            return ResponseEntity.ok(java.util.Map.of("amount", result.getAmount(), "newBalance", result.getNewBalance()));
        } catch (RuntimeException e) {
            return ResponseEntity.badRequest().body(java.util.Map.of("message", "Não foi possível registrar: confira categoria, conta, valor e data."));
        }
    }
}
