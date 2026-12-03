package com.pctheone.money_flow;

import com.pctheone.money_flow.utils.MoneyFormat;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class MoneyFormatTest {

    @Test
    void acceptsBrazilianAndInternationalInput() {
        assertEquals("12.50", MoneyFormat.format("12,50"));
        assertEquals("12.50", MoneyFormat.format("12.50"));
        assertEquals("1250.00", MoneyFormat.format("1.250,00"));
        assertEquals("1250.00", MoneyFormat.format("1,250.00"));
        assertEquals("1250", MoneyFormat.format("1.250"));
        assertEquals("1250000", MoneyFormat.format("1.250.000"));
        assertEquals("50", MoneyFormat.format("50"));
        assertEquals("7.5", MoneyFormat.format("7,5"));
        assertEquals("25.90", MoneyFormat.format("R$ 25,90"));
    }
}
