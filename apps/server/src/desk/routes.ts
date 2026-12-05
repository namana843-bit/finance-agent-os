import type { FastifyInstance } from "fastify";
import { buildTools, resolveLlmConfig, runAgent, SETUP_HINT } from "./agent.js";
import { envWithConnectors, listConnectors, removeConnector, saveConnector } from "./connectors.js";

const isLoopback = (ip: string) => ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";

export function registerDeskRoutes(app: FastifyInstance): void {
  app.get("/api/desk/status", async () => {
    const cfg = resolveLlmConfig(envWithConnectors());
    return cfg ? { ready: true, provider: cfg.provider, model: cfg.model } : { ready: false, hint: SETUP_HINT };
  });

  app.get("/api/desk/connectors", async () => ({ connectors: listConnectors() }));

  // Saving credentials is allowed only from this computer, never over the network.
  app.put<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/desk/connectors/:id", async (request, reply) => {
    if (!isLoopback(request.ip)) return reply.code(403).send({ error: "Connectors can only be changed from this computer." });
    try {
      saveConnector(request.params.id, request.body ?? {});
      return { ok: true };
    } catch (e) {
      return reply.code(400).send({ error: e instanceof Error ? e.message : "could not save" });
    }
  });

  app.delete<{ Params: { id: string } }>("/api/desk/connectors/:id", async (request, reply) => {
    if (!isLoopback(request.ip)) return reply.code(403).send({ error: "Connectors can only be changed from this computer." });
    removeConnector(request.params.id);
    return { ok: true };
  });

  app.post<{ Body: { messages?: Array<{ role: string; text: string }>; bot?: { name?: string; instructions?: string } } }>("/api/desk/chat", async (request, reply) => {
    const cfg = resolveLlmConfig(envWithConnectors());
    if (!cfg) return reply.code(503).send({ error: `No model connected. ${SETUP_HINT}` });
    const messages = request.body?.messages;
    if (!Array.isArray(messages) || !messages.length) return reply.code(400).send({ error: "messages required" });
    try {
      return await runAgent(messages, {
        config: cfg,
        tools: buildTools(),
        ...(request.body?.bot?.instructions ? { botInstructions: request.body.bot.instructions } : {}),
        ...(request.body?.bot?.name ? { botName: request.body.bot.name } : {}),
      });
    } catch (e) {
      return reply.code(502).send({ error: e instanceof Error ? e.message : "agent failed" });
    }
  });
}
