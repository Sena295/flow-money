package com.pctheone.money_flow.services;

import com.pctheone.money_flow.dto.AccountDTO;

import java.math.BigDecimal;
import java.util.List;

public interface AccountService {
    String addAccount(String description, BigDecimal balance, int ownerId);
    List<AccountDTO> listAllAccounts();
    String deleteAccount(Integer accountId);
    /** Define o saldo cadastrado da conta. Devolve false se a conta não existir. */
    boolean updateBalance(Integer accountId, BigDecimal balance);
}
