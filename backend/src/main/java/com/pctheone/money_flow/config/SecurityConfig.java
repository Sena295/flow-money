package com.pctheone.money_flow.config;

import com.pctheone.money_flow.security.JwtAuthenticationFilter;
import com.pctheone.money_flow.security.ShieldFilter;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.config.http.SessionCreationPolicy;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

@Configuration
public class SecurityConfig {
    @Bean
    public PasswordEncoder passwordEncoder(){
        return new BCryptPasswordEncoder();
    }

    /** Sem usuário padrão do Spring (que gerava uma senha aleatória no log): o login é só por JWT. */
    @Bean
    public UserDetailsService noDefaultUser() {
        return username -> { throw new UsernameNotFoundException("login apenas por token"); };
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http, JwtAuthenticationFilter jwtAuthenticationFilter, ShieldFilter shieldFilter) throws Exception {
        http
                .csrf(csrf -> csrf.disable())
                .httpBasic(basic -> basic.disable())
                .formLogin(form -> form.disable())
                .logout(logout -> logout.disable())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                        .requestMatchers("/api/auth/**", "/api/integration/**", "/error").permitAll()
                        // Atalhos do iPhone: a chave X-Flux-Key é conferida dentro do controlador
                        .requestMatchers(HttpMethod.GET, "/api/shortcuts/options").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/shortcuts/payment").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/shortcuts/undo").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/shortcuts/note").permitAll()
                            .anyRequest().authenticated()
                )
                .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(shieldFilter, JwtAuthenticationFilter.class)
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint((request, response, authException) ->
                                response.sendError(HttpServletResponse.SC_UNAUTHORIZED, "Unauthorized")));
        return http.build();
    }

}
