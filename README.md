# Flow Money

Personal finance tracker: log expenses by Telegram, Apple Pay or voice, and see the month on a dashboard. Includes an AI assistant that can answer questions about your money and act on it.

**[Live demo](https://sena295.github.io/flow-money/)** with fictitious data.

![Dashboard](docs/dashboard.png)

> **Credit.** This project is built on top of [Money Flow](https://github.com/guithepc/money-flow) by **guithepc** (Java, Spring Boot, React, PostgreSQL, Telegram bot). The upstream repository has no license file, so this repository is **private** until the author grants permission. Screenshots use demo data.

## What changed from the original

| Area | Original | This version |
|------|----------|--------------|
| Backend | Java + Spring Boot | Rewritten in Node (serverless functions), parity-tested route by route against the Java API (35/35 identical responses) |
| Hosting | Docker + VPS | Vercel + Supabase (Postgres), scheduled jobs through `pg_cron` |
| AI | none | Assistant with tool calling, receipt reading, voice notes, market data, provider fallback |
| Telegram | polling | Webhook, voice notes, receipt photos, confirm/undo buttons |
| Insights | dashboard only | Radar (forecast, budgets, subscriptions, anomalies, goals), daily spending suggestions |
| Credit cards | none | Invoices with closing/due dates, payments as transfers |
| Investments | none | Balances, contributions, CDI-based projections |
| Maps | none | Spending heat map by city/state |
| Apple Pay | none | Shortcut automation with spoken context, split-bill aware, undo |
| Security | JWT | Login rate limits, CAPTCHA, application shield that bans abusive IPs, Telegram alerts, strict headers |

## AI

- Gemini by default, with automatic fallback to other Gemini models and to OpenAI/Anthropic-compatible providers when a quota runs out.
- The assistant has tools to query transactions, summarize by month, plan a daily budget, log expenses, set budgets and goals, and look up market quotes and news.
- Receipt photos and voice notes are read by the model and turned into transactions.
- Short conversation memory plus saved history.

## Structure

```
api/        serverless entrypoint (Vercel)
servidor/   Node backend: routes, AI, Telegram, cards, investments, security
supabase/   SQL functions and data migration helpers
backend/    original Java backend (kept for reference and parity tests)
frontend/   React + TypeScript + Vite dashboard
voz/        optional speech-to-text service
docs/       iPhone install, Apple Pay shortcut, security notes
```

## Running

1. Copy `.env.example` to `.env` and fill your own values. **Never commit `.env`.**
2. Frontend: `cd frontend && npm install && npm run dev`.
3. Backend: deploy `api/` and `servidor/` on Vercel with the variables from `.env.example`, or use `docker-compose.yml` for the Java version.

## Security notes

- Secrets live only in environment variables. `.gitignore` blocks `.env`, bank statements, database dumps and tunnel credentials.
- Enable GitHub secret scanning and push protection on the repository.
- Financial data (statements, backups, CSV imports) is never part of this repository.

See `docs/SEGURANCA.md` for the layered defenses.
