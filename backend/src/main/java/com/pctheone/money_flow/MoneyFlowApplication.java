package com.pctheone.money_flow;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@org.springframework.scheduling.annotation.EnableScheduling
@SpringBootApplication
public class MoneyFlowApplication {

	public static void main(String[] args) {
		// Todas as datas do app (LocalDate.now) seguem Brasília, não UTC do container.
		java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone("America/Sao_Paulo"));
		SpringApplication.run(MoneyFlowApplication.class, args);
	}

}
