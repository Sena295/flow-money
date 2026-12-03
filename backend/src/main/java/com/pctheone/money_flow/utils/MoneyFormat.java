package com.pctheone.money_flow.utils;


public class MoneyFormat {

    /**
     * Converte um valor digitado para o formato decimal com ponto ("1234.50"). Aceita "12,50", "12.50", "1.250,00",
     * "1,250.00" e "1250". Com um único ponto e 1 ou 2 dígitos depois dele, o ponto é decimal ("12.50"); com 3 dígitos
     * ("1.250") é separador de milhar, como no padrão brasileiro.
     */
    public static String format(String amount){
        String s = amount.trim().replace("R$", "").replace(" ", "");
        int comma = s.lastIndexOf(',');
        int dot = s.lastIndexOf('.');
        if (comma >= 0 && dot >= 0) {
            // O último separador é o decimal; o outro é de milhar.
            char decimal = comma > dot ? ',' : '.';
            char thousands = decimal == ',' ? '.' : ',';
            return s.replace(String.valueOf(thousands), "").replace(decimal, '.');
        }
        if (comma >= 0) {
            return s.replace(".", "").replace(',', '.');
        }
        if (dot >= 0) {
            boolean singleDot = s.indexOf('.') == dot;
            int decimals = s.length() - dot - 1;
            if (singleDot && decimals >= 1 && decimals <= 2) return s; // "12.50"
            return s.replace(".", "");                                   // "1.250" ou "1.250.000"
        }
        return s;
    }
}
