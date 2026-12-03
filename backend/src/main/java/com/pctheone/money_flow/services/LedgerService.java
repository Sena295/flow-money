package com.pctheone.money_flow.services;

import com.pctheone.money_flow.dto.AccountDTO;
import com.pctheone.money_flow.dto.TransactionDTO;
import com.pctheone.money_flow.repositories.TransactionsRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/** Lançamentos de TODAS as contas, inclusive o VR (a listagem geral do app exclui carteiras de benefício). */
@Service
public class LedgerService {

    @Autowired
    AccountService accountService;

    @Autowired
    TransactionsRepository transactions;

    public List<TransactionDTO> all(LocalDate from, LocalDate to) {
        List<TransactionDTO> out = new ArrayList<>();
        for (AccountDTO a : accountService.listAllAccounts()) {
            out.addAll(transactions.listAllTransactionByAccount(from, to, a.getAccountId()));
        }
        return out;
    }
}
