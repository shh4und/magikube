# Magic Cube Daily — Telegram Mini App

Jogo de Cubo Mágico 3D (3x3) como desafio diário no Telegram Mini App, com:
- **Frontend:** HTML + CSS + TypeScript puros + Three.js (~144 KB gzip).
- **Backend:** Go + SQLite (WAL) + Solver Two-Phase de Kociemba.
- **Desafio diário:** Todos recebem o mesmo embaralhamento determinístico; o servidor valida a sequência de movimentos e o tempo.
- **Pontuação:** Quem resolve entra no leaderboard diário por tempo; quem não termina até a meia-noite recebe pontos proporcionais à proximidade da solução (passos restantes estimados pelo solver Kociemba), acumulados no **Rank Global**.

## Desenvolvimento local

Backend (com usuário simulado via `?dev=1`):
```bash
cd backend
DEV_MODE=true go run ./cmd/server
```

Frontend (em outro terminal, com proxy `/api` -> `:8080`):
```bash
cd frontend
npm run dev
```

Acesse `http://localhost:5173/?dev=1`.

## Produção (Docker + Reverse Proxy na `:8443`)

1. Copie `.env.example` para `.env` e preencha `BOT_TK` com o **mesmo token** do seu bot.
2. Suba o serviço:
   ```bash
   docker compose up -d --build
   ```
3. No seu reverse proxy (Caddy/Nginx) na porta `:8443`, encaminhe `https://cubo.seudominio.com:8443` para `http://127.0.0.1:8085`.
4. No `.env` do `telegram-bot`, defina `CUBE_APP_URL=https://cubo.seudominio.com:8443`.
