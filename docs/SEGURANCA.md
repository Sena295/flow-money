# Segurança do Flux (https://flow.example.com)

Defesa em camadas, de fora para dentro. Cada camada barra uma parte do que chega na seguinte.

| Camada | Onde | Estado |
|---|---|---|
| **CDN + anti-DDoS** (rede, TLS, HTTP) | Cloudflare | ativo (DDoS HTTP e TLS sempre ativos no plano gratuito) |
| **WAF** (conjunto gerenciado: exploits web, SQL injection, XSS) | Cloudflare | ativo ("Cloudflare managed ruleset: Always active") |
| **Bot Fight Mode** (desafia robôs) | Cloudflare | **ligado em 02/11/2026** |
| **Sem porta aberta** | roteador/PC | túnel só de saída; 5173/8080 só em 127.0.0.1; Postgres/Redis só na rede interna do Docker |
| **Limite de requisições (rate limit)** | nginx | login 6/min (+6), IA 20/min, API 20/s, 40 conexões por visitante; resposta 429 |
| **Bloqueio de varredura** | nginx | `/.env`, `/.git`, `/actuator`, `/wp-*`, `*.sql`, `*.jar`... respondem 404 seco |
| **Cabeçalhos** | nginx | HSTS, CSP restrita, X-Frame DENY, nosniff, COOP/CORP, Referrer-Policy |
| **IDS/IPS da aplicação ("escudo")** | backend | bane o IP por 15 min (inundação) ou 1 h (40 erros em 10 min) e avisa no Telegram |
| **Limite de login** | backend + Redis | 8 erros por IP / 20 por e-mail em 15 min bloqueiam; contadores sobrevivem a reinício |
| **CAPTCHA (Turnstile)** | Cloudflare + backend | **ativo** (widget Flux login, domínio flow.example.com); aparece no login após 3 senhas erradas do mesmo IP |
| **Redis** (cache e contadores) | Docker interno, com senha, sem disco | ativo; se cair, o app segue com memória local |
| Autenticação | backend | JWT; cadastro fechado; sem usuário padrão; bot do Telegram só do seu chat |

## Sobre IDS/IPS
Um IDS/IPS de rede (Suricata/Snort) olha pacotes que chegam ao servidor. Aqui **nenhum pacote da internet chega ao PC**: o túnel da
Cloudflare só faz conexão de saída, então o "IPS de borda" é a própria Cloudflare (WAF + DDoS + Bot Fight). O que existe no servidor
é o **escudo da aplicação** (detecta e bane abuso por IP) e o limite do nginx. Isso é honesto e suficiente para este desenho;
um IDS de rede só faria sentido se você abrisse portas no roteador, o que não é recomendado.

## CAPTCHA (Turnstile): como foi ligado (já feito em 02/11/2026)
1. Cloudflare > **Turnstile** > Add widget > domínio `flow.example.com`, modo *Managed*.
2. Copie a **Site Key** e a **Secret Key** para o `.env`: `TURNSTILE_SITE_KEY=...` e `TURNSTILE_SECRET=...`.
3. `docker compose up -d --no-deps --force-recreate backend`.
O CAPTCHA aparece no login só depois de 3 senhas erradas seguidas daquele IP.

## Configuração aplicada na Cloudflare (02/11/2026)
- **Feito:** Bot Fight Mode ligado; **Always Use HTTPS** ligado; **TLS mínimo 1.2** (era 1.0); regra de rate limiting Flux - limite de tentativas de login (10 req/10 s por IP em /api/auth/login, bloqueio de 10 s: o plano gratuito só permite 10 s); alerta **Tunnel health** por e-mail; widget Turnstile.
- **Security > Security rules > Rate limiting:** 1 regra gratuita: `URI Path = /api/auth/login`, 10 requisições por 10 s, ação Block por 10 min.
- **Notifications:** alerta de "Tunnel health" por e-mail (avisa se o túnel cair).
- Opcional, camada extra forte: **Zero Trust > Access** exigindo login por e-mail antes de ver o site (pode atrapalhar o app instalado no iPhone).

## Vazamento de dados: o que foi verificado (02/11/2026)
- Sem login, toda rota de dados responde 401; rotas de administração (`/actuator`, `/swagger`, `/h2-console`) não existem.
- Imagens Docker sem `.env`, sem mapas de código e sem credenciais; `.dockerignore` nos dois projetos.
- Erros não mostram stack trace; cabeçalho `Authorization: Bearer` malformado dava erro 500 e agora dá 401 (corrigido).
- Usuário padrão do Spring removido (gerava senha aleatória no log).
- Segredos (`JWT_SECRET`, `REDIS_PASSWORD`, token do Telegram, chave do Gemini) só em `.env`, fora do Git e das imagens.
- Pasta `backups/` contém cópias do banco: fica no PC, fora da web; trate como dado sensível.
