# Contributing

## Setup
```bash
pnpm install
pnpm build
pnpm start                              # server on :4132
pnpm --filter @finance/dashboard dev    # app on :5173
```

## Structure
- `apps/server/src/desk` - Finance Bots: agent loop, connectors, local CLI engines, routes
- `apps/server/src/cli`, `apps/server/src/llm` - CLI process runner, engine detection, model discovery
- `apps/server/src/server.ts` - Fastify server
- `apps/dashboard` - Vite + React app (Electron wrapper)

## Before a pull request
```bash
pnpm build
pnpm typecheck
pnpm test
```
