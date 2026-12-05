import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { envWithConnectors, listConnectors, saveConnector, storePath } from "../src/desk/connectors.js";

describe("desk connectors", () => {
  const env = { FINANCE_BOTS_HOME: mkdtempSync(join(tmpdir(), "fb-")) } as NodeJS.ProcessEnv;

  it("saves a key to a 0600 file and never lists the value", () => {
    saveConnector("groq", { apiKey: "gsk_secret" }, env);
    expect(statSync(storePath(env)).mode & 0o777).toBe(0o600);
    expect(readFileSync(storePath(env), "utf8")).toContain("gsk_secret");
    const listed = JSON.stringify(listConnectors(env));
    expect(listed).not.toContain("gsk_secret");
    expect(listConnectors(env).find((c) => c.id === "groq")?.configured).toBe(true);
  });

  it("feeds saved keys to the model resolver, real env wins", () => {
    expect(envWithConnectors(env).GROQ_API_KEY).toBe("gsk_secret");
    expect(envWithConnectors({ ...env, GROQ_API_KEY: "real" }).GROQ_API_KEY).toBe("real");
  });

  it("rejects empty values and connectors with no fields", () => {
    expect(() => saveConnector("groq", { apiKey: " " }, env)).toThrow();
    expect(() => saveConnector("gmail", { x: "y" }, env)).toThrow();
  });
});
