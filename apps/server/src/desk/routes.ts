import type { FastifyInstance } from "fastify";
import { buildTools, resolveLlmConfig, runAgent, SETUP_HINT, type LlmConfig } from "./agent.js";
import { envWithConnectors, listConnectors, removeConnector, saveConnector } from "./connectors.js";
import { clearDeskModel, deskModelToLlmConfig, engineModels, listDeskEngines, readDeskModel, saveDeskModel, testDeskEngine } from "./engines.js";

const isLoopback = (ip: string) => ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";

/** Active model backend: a saved local-CLI choice wins over keys/env. */
function activeLlm(): LlmConfig | null {
  const choice = readDeskModel();
  if (choice) {
    const cfg = deskModelToLlmConfig(choice);
    if (cfg) return cfg;
  }
  return resolveLlmConfig(envWithConnectors());
}

export function registerDeskRoutes(app: FastifyInstance): void {
  app.get("/api/desk/status", async () => {
    const cfg = activeLlm();
    return cfg
      ? { ready: true, provider: cfg.provider === "cli" ? cfg.engineName ?? "local CLI" : cfg.provider, model: cfg.model || "(default)", cli: cfg.provider === "cli" }
      : { ready: false, hint: SETUP_HINT };
  });

  // Local CLI engines: Claude Code, OpenCode, Gemini CLI, Cline, ... run bots with your logged-in CLI, no API key.
  app.get("/api/desk/engines", async () => {
    const engines = await listDeskEngines();
    const active = readDeskModel();
    return { engines, active };
  });

  app.get<{ Params: { id: string } }>("/api/desk/engines/:id/models", async (request, reply) => {
    try {
      return await engineModels(request.params.id);
    } catch (e) {
      return reply.code(404).send({ error: e instanceof Error ? e.message : "unknown engine" });
    }
  });

  // Prove a CLI works (installed + logged in), then make it the active model backend.
  app.post<{ Params: { id: string }; Body: { model?: string } }>("/api/desk/engines/:id/use", async (request, reply) => {
    if (!isLoopback(request.ip)) return reply.code(403).send({ error: "Model choice can only be changed from this computer." });
    const model = typeof request.body?.model === "string" && request.body.model ? request.body.model : undefined;
    try {
      const probe = await testDeskEngine(request.params.id, model);
      saveDeskModel({ engine: request.params.id, ...(model ? { model } : {}) });
      return { ok: true, probe };
    } catch (e) {
      return reply.code(502).send({ error: e instanceof Error ? e.message : "engine failed" });
    }
  });

  // Back to automatic: keys from Connect apps or the environment.
  app.delete("/api/desk/model", async (request, reply) => {
    if (!isLoopback(request.ip)) return reply.code(403).send({ error: "Model choice can only be changed from this computer." });
    clearDeskModel();
    return { ok: true };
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
    const cfg = activeLlm();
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
