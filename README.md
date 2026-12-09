# Finance Bots

[![CI](https://github.com/namana843-bit/finance-agent-os/actions/workflows/ci.yml/badge.svg)](https://github.com/namana843-bit/finance-agent-os/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)

Make as many AI bots as you want, each with its own job (Market Watcher, Risk Checker, News Explainer in Hindi, Chart Reader and more). Chat with one, or put several in a room. Bots read live Binance market data. They cannot place orders.

## What it looks like

| Meet Finance Bots | Make a bot |
| :--- | :--- |
| ![Welcome screen](docs/screenshots/fb-1-welcome.png) | ![Create a bot](docs/screenshots/fb-2-create.png) |

| Chat with one bot | A room of bots answering together |
| :--- | :--- |
| ![Chat with a bot](docs/screenshots/fb-3-chat.png) | ![A room of bots](docs/screenshots/fb-4-room.png) |

## Run it

```sh
pnpm install && pnpm build
pnpm start                             # server on :4132
pnpm --filter @finance/dashboard dev   # app on http://localhost:5173
```

Needs Node 22 and pnpm 9.

## Give the bots a brain

Open the app and press **Connect apps** in the sidebar. There are two ways:

1. **Local CLI, no API key.** If Claude Code, OpenCode, Gemini CLI, Cline, Codex or Cursor CLI is installed and logged in on this computer, press **Use this** under *Local CLIs*. The app tests it first and says plainly if it is not installed or not logged in. The server fetches live prices and hands them to the CLI.
2. **API key.** Add a free Groq or OpenRouter key, or point it at Ollama. Keys are typed into the app, saved to `~/.finance-bots/connectors.json` (mode 0600) and never sent back to the browser. You can also set `GROQ_API_KEY`, `OPENROUTER_API_KEY` or `OLLAMA_MODEL`. Connector changes are accepted from this computer only.

Binance market data is live. Binance account, Zerodha, Alpaca, Gmail, Telegram and GitHub are shown in the app as planned.

Bots are stored in your browser (localStorage), not on the server.

## How it is built

| Part | What it does |
| :--- | :--- |
| `apps/server` | Fastify server. Routes live in `src/desk` (`/api/desk/*`), plus `/api/health`. |
| `apps/server/src/llm`, `src/cli` | Local CLI detection, model discovery and the CLI driver. |
| `apps/dashboard` | React + Vite app, with an optional Electron wrapper. |

`finance-agent start` (the `finance-agent` binary in `apps/server`) starts the server from a terminal. `finance-agent status` checks a running one.

## Environment

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` / `FINANCE_PORT` | `4132` | Server port |
| `HOST` | `127.0.0.1` | Server bind address (only this computer; set 0.0.0.0 to expose, and add `ALLOWED_HOSTS`) |
| `ALLOWED_ORIGINS` | `http://localhost:3000,http://localhost:5173` | CORS allow-list |
| `FINANCE_DATA_DIR` | `~/.finance-agent` | Data directory |
| `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OLLAMA_MODEL` | none | Optional model backends |

## Test and CI

```sh
pnpm build
pnpm typecheck
pnpm test
```

CI runs install (frozen lockfile), build, typecheck and tests on every push and pull request to `main`.

## License

MIT
