import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import { registerDeskRoutes } from "./desk/routes.js";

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
  return app;
}
