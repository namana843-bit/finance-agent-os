import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { detectCliEngines } from "../llm/engines.js";
import { discoverCliModels } from "../llm/cli-models.js";
import { CliDriver } from "../llm/cli-driver.js";
import { storePath } from "./connectors.js";
import type { LlmConfig } from "./agent.js";

/**
 * Local CLI engines as model backends for Finance Bots.
 * A user who is already logged into Claude Code, OpenCode, Gemini CLI, Cline, etc.
 * runs bots through that CLI, no API key needed.
 */

export interface DeskEngine {
  id: string;
  name: string;
  command: string;
  installed: boolean;
  path?: string;
  install: string;
  /** Log into the CLI itself, e.g. run `claude` once. */
  login: string;
  suggestedArgs: string[];
}

/** Engines Finance Bots offers. Subset of the engine catalog, the ones with real login flows. */
const DESK_ENGINES: Array<Omit<DeskEngine, "installed" | "path">> = [
  { id: "claude", name: "Claude Code", command: "claude", install: "npm install -g @anthropic-ai/claude-code", login: "Run `claude` in a terminal once and log in.", suggestedArgs: ["-p", "{prompt}", "--model", "{model}"] },
  { id: "opencode", name: "OpenCode", command: "opencode", install: "npm install -g opencode-ai", login: "Run `opencode auth login` in a terminal.", suggestedArgs: ["run", "{prompt}"] },
  { id: "gemini", name: "Gemini CLI", command: "gemini", install: "npm install -g @google/gemini-cli", login: "Run `gemini` in a terminal once and log in.", suggestedArgs: ["-p", "{prompt}", "-m", "{model}"] },
  { id: "cline", name: "Cline", command: "cline", install: "npm install -g cline", login: "Run `cline auth` in a terminal.", suggestedArgs: ["--json", "{prompt}"] },
  { id: "codex", name: "Codex CLI", command: "codex", install: "npm install -g @openai/codex", login: "Run `codex login` in a terminal.", suggestedArgs: ["exec", "{prompt}"] },
  { id: "cursor-agent", name: "Cursor CLI", command: "cursor-agent", install: "Install from cursor.com (cursor-agent).", login: "Run `cursor-agent login` in a terminal.", suggestedArgs: ["-p", "{prompt}", "--model", "{model}"] },
];

const STORE_KEY = "desk-model";

export interface DeskModelChoice {
  engine: string;
  model?: string;
}

function deskStorePath(env: NodeJS.ProcessEnv): string {
  return storePath(env);
}

export function readDeskModel(env: NodeJS.ProcessEnv = process.env): DeskModelChoice | null {
  const p = deskStorePath(env);
  if (!existsSync(p)) return null;
  try {
    const store = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
    const v = store[STORE_KEY];
    if (v && typeof v === "object" && typeof (v as DeskModelChoice).engine === "string") {
      const c = v as DeskModelChoice;
      return { engine: c.engine, ...(typeof c.model === "string" && c.model ? { model: c.model } : {}) };
    }
    return null;
  } catch {
    return null;
  }
}

function writeDeskModel(choice: DeskModelChoice | null, env: NodeJS.ProcessEnv): void {
  const p = deskStorePath(env);
  let store: Record<string, unknown> = {};
  if (existsSync(p)) {
    try {
      store = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
    } catch {
      store = {};
    }
  }
  if (choice) store[STORE_KEY] = choice;
  else delete store[STORE_KEY];
  mkdirSync(join(p, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(store, null, 2), { mode: 0o600 });
  chmodSync(p, 0o600);
}

export const saveDeskModel = (choice: DeskModelChoice, env: NodeJS.ProcessEnv = process.env) => writeDeskModel(choice, env);
export const clearDeskModel = (env: NodeJS.ProcessEnv = process.env) => writeDeskModel(null, env);

/** Detect which of the desk engines are installed on this computer. */
export async function listDeskEngines(execImpl?: (cmd: string) => Promise<string | null>): Promise<DeskEngine[]> {
  const detected = await detectCliEngines(execImpl);
  const byCommand = new Map(detected.map((d) => [d.command, d]));
  return DESK_ENGINES.map((e) => {
    const d = byCommand.get(e.command);
    return { ...e, installed: Boolean(d?.found), ...(d?.path ? { path: d.path } : {}) };
  });
}

/** Models a CLI accepts, best effort. Never throws. */
export async function engineModels(engineId: string): Promise<{ source: string; models: Array<{ id: string; name: string; description?: string }>; error?: string }> {
  const def = DESK_ENGINES.find((e) => e.id === engineId);
  if (!def) throw new Error(`unknown engine ${engineId}`);
  const r = await discoverCliModels(def.command, { providerId: `cli-${def.command}` });
  return { source: r.source, models: r.models, ...(r.error ? { error: r.error } : {}) };
}

/** Turn a raw CLI failure into a message a normal user can act on. */
export function friendlyCliError(engine: Pick<DeskEngine, "name" | "login" | "install">, raw: string): string {
  const s = raw.toLowerCase();
  if (/not logged in|unauthorized|authentication|auth required|please log in|login required|invalid api key|api key|credential/.test(s)) {
    return `${engine.name} is installed but not logged in. ${engine.login}`;
  }
  if (/timed? ?out|killed/.test(s)) {
    return `${engine.name} took too long to answer. If it is waiting for a login, open a terminal and log in first: ${engine.login}`;
  }
  if (/not found|enoent|spawn/.test(s)) {
    return `${engine.name} was not found on this computer. Install it with: ${engine.install}`;
  }
  return `${engine.name} failed: ${raw.slice(0, 200)}`;
}

/** Run a tiny prompt through the CLI to prove it works. Throws a friendly error on failure. */
export async function testDeskEngine(engineId: string, model?: string, timeoutMs = 90_000): Promise<string> {
  const engines = await listDeskEngines();
  const engine = engines.find((e) => e.id === engineId);
  if (!engine) throw new Error(`unknown engine ${engineId}`);
  if (!engine.installed) throw new Error(`${engine.name} is not installed. Install it with: ${engine.install}`);
  const driver = new CliDriver({ command: engine.path ?? engine.command, args: engine.suggestedArgs, timeoutMs, ...(model ? { model } : {}) });
  try {
    const text = await driver.complete("Reply with the single word: ok");
    if (!text.trim()) throw new Error("empty CLI response");
    return text.trim().slice(0, 200);
  } catch (e) {
    throw new Error(friendlyCliError(engine, e instanceof Error ? e.message : String(e)));
  }
}

/** A saved CLI choice becomes an LlmConfig, if the engine is known. */
export function deskModelToLlmConfig(choice: DeskModelChoice): LlmConfig | null {
  const def = DESK_ENGINES.find((e) => e.id === choice.engine);
  if (!def) return null;
  return {
    provider: "cli",
    baseUrl: "",
    apiKey: "",
    model: choice.model ?? "",
    command: def.command,
    args: def.suggestedArgs,
    engineId: def.id,
    engineName: def.name,
    engineInstall: def.install,
    engineLogin: def.login,
  };
}

export const DESK_ENGINE_DEFS = DESK_ENGINES;
