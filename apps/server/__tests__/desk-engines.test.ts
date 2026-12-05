import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAgent, buildTools, mentionedSymbols, liveMarketContext } from "../src/desk/agent.js";
import {
  clearDeskModel,
  deskModelToLlmConfig,
  friendlyCliError,
  listDeskEngines,
  readDeskModel,
  saveDeskModel,
  DESK_ENGINE_DEFS,
} from "../src/desk/engines.js";

let home: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "fb-engines-"));
  env = { FINANCE_BOTS_HOME: home };
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("desk model choice store", () => {
  it("is empty by default", () => {
    expect(readDeskModel(env)).toBeNull();
  });

  it("round-trips a choice and clears", () => {
    saveDeskModel({ engine: "claude", model: "sonnet" }, env);
    expect(readDeskModel(env)).toEqual({ engine: "claude", model: "sonnet" });
    clearDeskModel(env);
    expect(readDeskModel(env)).toBeNull();
  });

  it("ignores a corrupt store file", async () => {
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "connectors.json"), "not json");
    expect(readDeskModel(env)).toBeNull();
  });

  it("keeps existing connector entries when saving the model choice", () => {
    saveDeskModel({ engine: "gemini" }, env);
    saveDeskModel({ engine: "claude" }, env);
    expect(readDeskModel(env)).toEqual({ engine: "claude" });
  });
});

describe("deskModelToLlmConfig", () => {
  it("maps a known engine to a cli LlmConfig", () => {
    const cfg = deskModelToLlmConfig({ engine: "claude", model: "sonnet" });
    expect(cfg?.provider).toBe("cli");
    expect(cfg?.command).toBe("claude");
    expect(cfg?.model).toBe("sonnet");
    expect(cfg?.args).toContain("{prompt}");
  });

  it("returns null for an unknown engine", () => {
    expect(deskModelToLlmConfig({ engine: "nope" })).toBeNull();
  });
});

describe("listDeskEngines", () => {
  it("reports installed state from detection", async () => {
    const engines = await listDeskEngines(async (cmd) => (cmd === "claude" ? "/usr/bin/claude" : null));
    const claude = engines.find((e) => e.id === "claude");
    const opencode = engines.find((e) => e.id === "opencode");
    expect(claude?.installed).toBe(true);
    expect(claude?.path).toBe("/usr/bin/claude");
    expect(opencode?.installed).toBe(false);
    expect(opencode?.install).toContain("npm install");
  });
});

describe("friendlyCliError", () => {
  const engine = DESK_ENGINE_DEFS[0];
  it("explains a login problem", () => {
    const msg = friendlyCliError(engine, "Error: not logged in");
    expect(msg).toContain("not logged in");
    expect(msg).toContain(engine.login);
  });
  it("explains a timeout", () => {
    expect(friendlyCliError(engine, "CLI process killed (timeout 90000ms)")).toContain("too long");
  });
  it("explains a missing binary", () => {
    expect(friendlyCliError(engine, "spawn claude ENOENT")).toContain("not found");
  });
});

describe("runAgent with a cli backend", () => {
  const cfg = { provider: "cli", baseUrl: "", apiKey: "", model: "", command: "claude", args: ["-p", "{prompt}"], engineId: "claude", engineName: "Claude Code", engineInstall: "", engineLogin: "Run claude." };

  it("sends one composed prompt and returns the reply", async () => {
    let seen = "";
    const out = await runAgent(
      [
        { role: "user", text: "BTC kya kar raha hai?" },
        { role: "assistant", text: "upar" },
      ],
      { config: cfg, tools: buildTools(), cliComplete: async (p) => { seen = p; return "theek chal raha hai"; }, botName: "Quill", botInstructions: "simple Hindi" },
    );
    expect(out.reply).toBe("theek chal raha hai");
    expect(out.steps.length).toBeLessThanOrEqual(1);
    expect(seen).toContain("BTC kya kar raha hai?");
    expect(seen).toContain("You are Quill");
    expect(seen).toContain("simple Hindi");
  });

  it("wraps CLI failures in a friendly message", async () => {
    await expect(
      runAgent([{ role: "user", text: "hi" }], { config: cfg, tools: buildTools(), cliComplete: async () => { throw new Error("not logged in"); } }),
    ).rejects.toThrow(/not logged in/);
  });
});

describe("price injection for cli bots", () => {
  it("finds coins in Hindi/English text", () => {
    expect(mentionedSymbols("BTC aur Ethereum kya kar rahe hain, SOLUSDT bhi")).toEqual(["BTC", "ETH", "SOL"]);
    expect(mentionedSymbols("hello")).toEqual([]);
  });

  it("puts fetched data in the context and survives failures", async () => {
    const tools = [
      { name: "get_24h_stats", description: "", parameters: {}, run: async (a: Record<string, unknown>) => ({ symbol: a.symbol, last: "123" }) },
      { name: "top_by_volume", description: "", parameters: {}, run: async () => { throw new Error("down"); } },
    ];
    const ctx = await liveMarketContext("btc?", tools);
    expect(ctx).toContain("BTC");
    expect(ctx).toContain("123");
    expect(await liveMarketContext("hi", [])).toContain("could not be fetched");
  });

  it("includes the live data in the CLI prompt", async () => {
    let seen = "";
    const cfg = { provider: "cli", baseUrl: "", apiKey: "", model: "", command: "claude", args: ["-p", "{prompt}"], engineId: "claude", engineName: "Claude Code", engineInstall: "", engineLogin: "" };
    const tools = [{ name: "get_24h_stats", description: "", parameters: {}, run: async () => ({ last: "99999" }) }];
    await runAgent([{ role: "user", text: "bitcoin price?" }], { config: cfg, tools, cliComplete: async (p) => { seen = p; return "ok"; } });
    expect(seen).toContain("99999");
  });
});
