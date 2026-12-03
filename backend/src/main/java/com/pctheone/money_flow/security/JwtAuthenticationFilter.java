package com.pctheone.money_flow.security;

import com.pctheone.money_flow.services.AuthService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Collections;
import java.util.Optional;

@Component
public class JwtAuthenticationFilter extends OncePerRequestFilter {
    private final AuthService authService;
    public JwtAuthenticationFilter(AuthService authService){
        this.authService = authService;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain) throws ServletException, IOException {
        String bearer = request.getHeader("Authorization");
        // Cabeçalho malformado (ex.: "Bearer" sem token) vale como não autenticado, nunca como erro 500.
        if (bearer != null && bearer.startsWith("Bearer ") && bearer.length() > 7){
            String token = bearer.substring(7).trim();
            Optional<Integer> ownerId = Optional.empty();
            try {
                ownerId = authService.validateToken(token);
            } catch (RuntimeException ignored) {
                // token inválido: segue sem autenticação
            }
            if (ownerId.isPresent()) {
                UsernamePasswordAuthenticationToken authenticationToken = new UsernamePasswordAuthenticationToken(ownerId.get(), null, Collections.emptyList());
                SecurityContextHolder.getContext().setAuthentication(authenticationToken);
            }

        }
        filterChain.doFilter(request, response);
    }
}
