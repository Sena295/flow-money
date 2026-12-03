package com.pctheone.money_flow.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;


@Configuration
public class WebConfig implements WebMvcConfigurer {

    @Value("${app.cors.allowed-origins:http://localhost:5173}")
    private String[] allowedOrigins;

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/transactions/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET", "POST");
        registry.addMapping("/api/security/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET");
        registry.addMapping("/api/shortcuts/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET", "POST", "DELETE");
        registry.addMapping("/api/radar/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET");
        registry.addMapping("/api/settings/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET", "PUT");
        registry.addMapping("/api/categories/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET");
        registry.addMapping("/api/accounts/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET", "PUT", "DELETE");
        registry.addMapping("/api/ai/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET", "POST", "DELETE");
        registry.addMapping("/api/profile/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET", "POST");
        registry.addMapping("/api/auth/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("POST");
    }
}
