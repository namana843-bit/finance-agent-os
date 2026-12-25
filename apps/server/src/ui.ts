import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";

/**
 * The built dashboard (apps/dashboard/dist), when this build ships one.
 *
 * The desktop app points FINANCE_UI_DIR at the copy inside its own resources, so the
 * window is served by this server on 127.0.0.1 and the UI talks to the API on its own
 * origin (no CORS, nothing new reachable from the network). A dev checkout falls back
 * to the sibling dashboard build; without a build there is no UI and the server is
 * API-only, exactly as before.
 */
export function resolveUiDir(): string | null {
  const fromEnv = (process.env.FINANCE_UI_DIR ?? "").trim();
  const candidates = fromEnv
    ? [fromEnv]
    : [join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dashboard", "dist")];
  for (const dir of candidates) {
    try {
      if (existsSync(join(dir, "index.html"))) return resolve(dir);
    } catch {
      /* ignore unreadable candidate */
    }
  }
  return null;
}

/** Serve the built dashboard from the same origin as the API. Returns false when there is none. */
export async function registerUi(app: FastifyInstance): Promise<boolean> {
  const root = resolveUiDir();
  if (!root) return false;
  await app.register(fastifyStatic, { root, prefix: "/", index: ["index.html"] });
  app.setNotFoundHandler((request, reply) => {
    if (request.method === "GET" && !request.url.startsWith("/api/")) {
      return reply.type("text/html; charset=utf-8").sendFile("index.html");
    }
    return reply.code(404).send({ error: "Not found" });
  });
  return true;
}
