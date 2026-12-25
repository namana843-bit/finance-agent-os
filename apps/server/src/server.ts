import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import { registerDeskRoutes } from "./desk/routes.js";
import { registerUi } from "./ui.js";

export interface ServerOptions {
  logger?: boolean;
}

/** Finance Bots server: the /api/desk routes plus a health check. */
export async function buildServer(opts: ServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? true });

  const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? process.env.CORS_ORIGINS ?? "http://localhost:3000,http://localhost:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  // Block DNS-rebinding: a web page can point its own domain at 127.0.0.1 and then talk to this
  // server as "same origin". Only answer requests addressed to this computer (or hosts you list).
  const allowedHosts = new Set(
    ["localhost", "127.0.0.1", "[::1]", ...(process.env.ALLOWED_HOSTS ?? "").split(",")].map((h) => h.trim().toLowerCase()).filter(Boolean),
  );
  app.addHook("onRequest", async (request, reply) => {
    if (allowedHosts.has("*")) return;
    const host = String(request.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
    if (!allowedHosts.has(host)) return reply.code(403).send({ error: "Host not allowed." });
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes(origin) || allowedOrigins.includes("*")) return cb(null, true);
      return cb(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  });

  app.get("/api/health", async () => ({
    status: "ok",
    pid: process.pid,
    app: "finance-bots",
    uptime: process.uptime(),
    timestamp: Date.now(),
    version: "0.1.0",
  }));

  registerDeskRoutes(app);
  // Desktop builds ship the built dashboard and serve it from this same origin.
  await registerUi(app);
  return app;
}
