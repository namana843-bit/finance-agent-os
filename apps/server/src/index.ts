import { buildServer } from "./server.js";

// `finance-agent <command>` is handled by cli.ts; plain `node dist/index.js` starts the server.
const cliCommands = new Set(["setup", "start", "serve", "status", "help", "--help", "-h"]);
const firstArg = process.argv[2];
if (firstArg && cliCommands.has(firstArg)) {
  const { main: cliMain } = await import("./cli.js");
  process.exit(await cliMain(process.argv.slice(2)));
}

const port = Number(process.env.FINANCE_PORT || process.env.PORT || 4132);
const host = process.env.HOST || "127.0.0.1";

const server = await buildServer();
try {
  await server.listen({ port, host });
  console.log(`[finance-bots] server listening on http://${host}:${port}`);
} catch (err) {
  console.error("[finance-bots] failed to start:", err);
  process.exit(1);
}

const shutdown = async (signal: string) => {
  console.log(`\n[finance-bots] received ${signal}, shutting down`);
  await server.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
