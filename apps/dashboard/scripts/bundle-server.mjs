/**
 * Bundle the Finance Bots server into one file the desktop app can run with Electron's Node.
 *
 * The server is a pnpm workspace package, so a packaged copy cannot rely on node_modules
 * symlinks. esbuild inlines the server and its dependencies (fastify, @fastify/cors,
 * @fastify/static) into dist-server/server.mjs; node builtins stay external.
 */
import { build } from "esbuild";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const dashboardDir = path.resolve(here, "..");
const entry = path.resolve(dashboardDir, "..", "server", "src", "index.ts");
const outfile = path.resolve(dashboardDir, "dist-server", "server.mjs");

rmSync(path.dirname(outfile), { recursive: true, force: true });

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  logLevel: "info",
  // Bundled CommonJS dependencies call require() at runtime; give them a real one.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);",
  },
});

console.log(`[desktop] server bundled -> ${path.relative(dashboardDir, outfile)}`);
