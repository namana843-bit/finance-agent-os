import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../src/server.js";

describe("Finance Bots server", () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildServer({ logger: false });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it("answers the health check", async () => {
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok", app: "finance-bots" });
  });

  it("serves the desk status and engines routes", async () => {
    const status = await app.inject({ method: "GET", url: "/api/desk/status" });
    expect(status.statusCode).toBe(200);
    const engines = await app.inject({ method: "GET", url: "/api/desk/engines" });
    expect(engines.statusCode).toBe(200);
    expect(Array.isArray(engines.json().engines)).toBe(true);
  });

  it("no longer serves the old trading routes", async () => {
    const res = await app.inject({ method: "GET", url: "/api/portfolio" });
    expect(res.statusCode).toBe(404);
  });
});

describe("host check", () => {
  it("rejects requests addressed to another host name (DNS rebinding)", async () => {
    const app = await buildServer({ logger: false });
    const bad = await app.inject({ method: "GET", url: "/api/health", headers: { host: "evil.example.com:4132" } });
    expect(bad.statusCode).toBe(403);
    const ok = await app.inject({ method: "GET", url: "/api/health", headers: { host: "localhost:4132" } });
    expect(ok.statusCode).toBe(200);
    await app.close();
  });
});
