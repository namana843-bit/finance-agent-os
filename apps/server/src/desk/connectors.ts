import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * App connectors. Credentials are typed into the local app, written to a 0600 file on this machine,
 * and never returned by the API (only whether they are set). Nothing here goes through chat.
 */

export interface ConnectorDef {
  id: string;
  name: string;
  group: "Market data" | "AI model" | "Broker" | "Apps";
  description: string;
  /** "live" works now, "setup" saves credentials that a feature uses, "planned" is not built. */
  status: "live" | "setup" | "planned";
  fields: Array<{ key: string; label: string; secret: boolean }>;
  note?: string;
}

export const CONNECTORS: ConnectorDef[] = [
  { id: "binance-market", name: "Binance market data", group: "Market data", description: "Public prices, 24h stats and candles. No key needed.", status: "live", fields: [] },
  { id: "groq", name: "Groq (free AI model)", group: "AI model", description: "Free Llama models for your bots. Key from console.groq.com.", status: "setup", fields: [{ key: "apiKey", label: "API key", secret: true }], note: "Used by bots as soon as it is saved." },
  { id: "openrouter", name: "OpenRouter", group: "AI model", description: "Free and paid models from many providers.", status: "setup", fields: [{ key: "apiKey", label: "API key", secret: true }], note: "Used by bots as soon as it is saved." },
  { id: "ollama", name: "Ollama (on this computer)", group: "AI model", description: "Run a small open model locally, free.", status: "setup", fields: [{ key: "model", label: "Model name, e.g. qwen2.5:7b", secret: false }], note: "Needs Ollama running on this computer." },
  { id: "binance-account", name: "Binance account (read-only)", group: "Broker", description: "Your balances and trades. Use a read-only API key with trading and withdrawals off.", status: "planned", fields: [{ key: "apiKey", label: "API key", secret: true }, { key: "apiSecret", label: "API secret", secret: true }], note: "Keys can be saved now. Reading your account is not built yet." },
  { id: "zerodha", name: "Zerodha Kite", group: "Broker", description: "Indian stocks and F&O.", status: "planned", fields: [] },
  { id: "alpaca", name: "Alpaca", group: "Broker", description: "US stocks, paper trading.", status: "planned", fields: [] },
  { id: "gmail", name: "Gmail", group: "Apps", description: "Let a bot read and draft email.", status: "planned", fields: [] },
  { id: "telegram", name: "Telegram", group: "Apps", description: "Alerts and chat from your phone.", status: "planned", fields: [] },
  { id: "github", name: "GitHub", group: "Apps", description: "Save strategy code.", status: "planned", fields: [] },
];

type Store = Record<string, Record<string, string>>;

export function storePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.FINANCE_BOTS_HOME ?? join(homedir(), ".finance-bots"), "connectors.json");
}

export function readStore(env: NodeJS.ProcessEnv = process.env): Store {
  const p = storePath(env);
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, "utf8")) as Store;
  } catch {
    return {};
  }
}

function writeStore(store: Store, env: NodeJS.ProcessEnv): void {
  const p = storePath(env);
  mkdirSync(join(p, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(store, null, 2), { mode: 0o600 });
  chmodSync(p, 0o600);
}

export function saveConnector(id: string, values: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env): void {
  const def = CONNECTORS.find((c) => c.id === id);
  if (!def || !def.fields.length) throw new Error("this connector has nothing to save");
  const clean: Record<string, string> = {};
  for (const f of def.fields) {
    const v = values[f.key];
    if (typeof v !== "string" || !v.trim() || v.length > 500) throw new Error(`${f.label} is required`);
    clean[f.key] = v.trim();
  }
  const store = readStore(env);
  store[id] = clean;
  writeStore(store, env);
}

export function removeConnector(id: string, env: NodeJS.ProcessEnv = process.env): void {
  const store = readStore(env);
  delete store[id];
  writeStore(store, env);
}

/** Public view: never includes values. */
export function listConnectors(env: NodeJS.ProcessEnv = process.env) {
  const store = readStore(env);
  return CONNECTORS.map((c) => ({
    id: c.id,
    name: c.name,
    group: c.group,
    description: c.description,
    status: c.status,
    note: c.note ?? null,
    fields: c.fields,
    configured: c.status === "live" ? true : Boolean(store[c.id]),
  }));
}

/** Environment overlay so saved connector keys feed the model resolver. Real env vars win. */
export function envWithConnectors(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const store = readStore(env);
  const out: NodeJS.ProcessEnv = { ...env };
  if (!out.GROQ_API_KEY && store.groq?.apiKey) out.GROQ_API_KEY = store.groq.apiKey;
  if (!out.OPENROUTER_API_KEY && store.openrouter?.apiKey) out.OPENROUTER_API_KEY = store.openrouter.apiKey;
  if (!out.OLLAMA_MODEL && store.ollama?.model) out.OLLAMA_MODEL = store.ollama.model;
  return out;
}
