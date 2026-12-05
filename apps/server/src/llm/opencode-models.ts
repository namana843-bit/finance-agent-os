import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import http from "node:http";

const execFileAsync = promisify(execFile);

export interface OpencodeAgentModelConfig {
  model: string;
  small_model: string;
  model_available: boolean;
  small_model_available: boolean;
}

export interface OpencodeProjectConfig {
  exists: boolean;
  path?: string;
  default_model?: string;
  default_model_available?: boolean;
  small_model?: string;
  small_model_available?: boolean;
  agents?: Record<string, OpencodeAgentModelConfig>;
  error?: string;
}

export interface OpencodeModelsResponse {
  available: boolean;
  cliPath: string | null;
  total: number;
  models: string[];
  grouped: Record<string, string[]>;
  projectConfig?: OpencodeProjectConfig;
  cachedAt?: number;
  error?: string;
}

let inMemoryCache: OpencodeModelsResponse | null = null;
let inMemoryCacheTime = 0;
const CACHE_TTL_MS = 120_000; // 2 minutes in memory
const DISK_CACHE_TTL_MS = 60_000; // 1 minute on disk

function findWorkspaceRoot(): string {
  let cur = process.cwd();
  for (let i = 0; i < 5; i++) {
    if (existsSync(path.join(cur, "pnpm-workspace.yaml"))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return process.cwd();
}

/** Locate the OpenCode CLI: env override, PATH, then common install locations. */
async function findOpencodePath(): Promise<string | null> {
  const envPath = process.env.OPENCODE_CLI_PATH;
  if (envPath && existsSync(envPath)) return envPath;
  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    const { stdout } = await execFileAsync(cmd, ["opencode"], { timeout: 5_000, windowsHide: true });
    const first = stdout.trim().split("\n")[0]?.trim();
    if (first) return first;
  } catch {
    // not on PATH
  }
  const home = os.homedir();
  const candidates = [
    "/usr/local/bin/opencode",
    "/usr/bin/opencode",
    path.join(home, ".opencode", "bin", "opencode"),
    path.join(home, ".local", "bin", "opencode"),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

async function probeOpencodeVersion(bin: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(bin, ["--version"], { timeout: 5_000, windowsHide: true });
    const lines = stdout.trim().split("\n");
    return lines.length ? lines[lines.length - 1].trim() : null;
  } catch {
    return null;
  }
}

/** Models from `opencode models`, best effort. */
async function cliModels(bin: string, cwd: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync(bin, ["models"], { timeout: 10_000, cwd, windowsHide: true });
    return stdout
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && !l.startsWith("Error"));
  } catch {
    return [];
  }
}

/** Locally served Ollama models, best effort (2s timeout). */
function ollamaLocalModels(): Promise<string[]> {
  return new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port: 11434, path: "/api/tags", timeout: 2_000, headers: { "User-Agent": "FinanceAgentOS/1.0" } },
      (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => {
          try {
            const data = JSON.parse(body);
            const names = (data.models ?? [])
              .map((m: { name?: string }) => m?.name)
              .filter(Boolean)
              .map((n: string) => (n.endsWith(":latest") ? n.slice(0, -":latest".length) : n));
            resolve(names);
          } catch {
            resolve([]);
          }
        });
      },
    );
    req.on("error", () => resolve([]));
    req.on("timeout", () => {
      req.destroy();
      resolve([]);
    });
  });
}

/** Models named in opencode.json (project and user config). */
function configuredModels(workspaceRoot: string): string[] {
  const out: string[] = [];
  for (const p of [path.join(workspaceRoot, "opencode.json"), path.join(os.homedir(), ".config", "opencode", "opencode.json")]) {
    if (!existsSync(p)) continue;
    try {
      const cfg = JSON.parse(readFileSync(p, "utf8"));
      const providers = (cfg.provider ?? {}) as Record<string, { models?: Record<string, unknown> }>;
      for (const [provName, prov] of Object.entries(providers)) {
        for (const modKey of Object.keys(prov.models ?? {})) {
          out.push(`${provName}/${modKey}`);
        }
      }
    } catch {
      // ignore broken config
    }
  }
  return out;
}

function groupModels(models: string[]): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const m of models) {
    const prefix = m.includes("/") ? m.split("/")[0] : "other";
    (grouped[prefix] ??= []).push(m);
  }
  return grouped;
}

function parseProjectConfig(workspaceRoot: string, availableModels: string[]): OpencodeProjectConfig {
  const configPath = path.join(workspaceRoot, "opencode.json");
  if (!existsSync(configPath)) return { exists: false };
  try {
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    const defaultModel = config.model ?? "ollama/qwen2.5:0.5b";
    const smallModel = config.small_model ?? defaultModel;
    const agents: Record<string, OpencodeAgentModelConfig> = {};
    const agentSection = (config.agent ?? {}) as Record<string, { model?: string; small_model?: string }>;
    for (const [agentId, a] of Object.entries(agentSection)) {
      const aModel = a.model ?? defaultModel;
      agents[agentId] = {
        model: aModel,
        small_model: a.small_model ?? aModel,
        model_available: availableModels.includes(aModel),
        small_model_available: true,
      };
    }
    return {
      exists: true,
      path: configPath,
      default_model: defaultModel,
      default_model_available: availableModels.includes(defaultModel),
      small_model: smallModel,
      small_model_available: availableModels.includes(smallModel),
      agents,
    };
  } catch (err) {
    return { exists: true, error: err instanceof Error ? err.message : String(err) };
  }
}

interface DiscoveryPayload {
  available: boolean;
  cliPath: string | null;
  cliVersion: string | null;
  models: string[];
  grouped: Record<string, string[]>;
  projectConfig: OpencodeProjectConfig;
  cached_at: number;
}

async function discover(workspaceRoot: string): Promise<DiscoveryPayload> {
  const bin = await findOpencodePath();
  const set = new Set<string>();
  if (bin) {
    for (const m of await cliModels(bin, workspaceRoot)) set.add(m);
  }
  for (const m of await ollamaLocalModels()) {
    set.add(`ollama/${m}`);
    set.add(`opencode/${m}`);
  }
  for (const m of configuredModels(workspaceRoot)) set.add(m);
  const models = [...set].sort();
  return {
    available: bin !== null,
    cliPath: bin,
    cliVersion: bin ? await probeOpencodeVersion(bin) : null,
    models,
    grouped: groupModels(models),
    projectConfig: parseProjectConfig(workspaceRoot, models),
    cached_at: Date.now() / 1000,
  };
}

function readDiskCache(cacheFilePath: string): DiscoveryPayload | null {
  if (!existsSync(cacheFilePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(cacheFilePath, "utf8"));
    if (Date.now() - (parsed.cached_at ?? 0) * 1000 < DISK_CACHE_TTL_MS && Array.isArray(parsed.models)) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

function writeDiskCache(cacheFilePath: string, payload: DiscoveryPayload): void {
  try {
    mkdirSync(path.dirname(cacheFilePath), { recursive: true });
    writeFileSync(cacheFilePath, JSON.stringify(payload, null, 2), "utf8");
  } catch {
    // ignore
  }
}

function toResponse(payload: DiscoveryPayload): OpencodeModelsResponse {
  return {
    available: payload.available,
    cliPath: payload.cliPath,
    total: payload.models.length,
    models: payload.models,
    grouped: payload.grouped,
    projectConfig: payload.projectConfig,
    cachedAt: Math.round(payload.cached_at * 1000),
  };
}

/**
 * Discovers the available OpenCode models: runs `opencode models`, adds local
 * Ollama models and models configured in opencode.json. Pure Node, no Python.
 * Never crashes the server; on failure returns an empty response with `error`.
 */
export async function getOpencodeModels(options: { refresh?: boolean } = {}): Promise<OpencodeModelsResponse> {
  const now = Date.now();
  if (!options.refresh && inMemoryCache && now - inMemoryCacheTime < CACHE_TTL_MS) {
    return inMemoryCache;
  }

  const workspaceRoot = findWorkspaceRoot();
  const cacheFilePath = path.join(workspaceRoot, ".data", "opencode-models-cache.json");

  if (!options.refresh) {
    const disk = readDiskCache(cacheFilePath);
    if (disk && disk.models.length > 0) {
      const response = toResponse(disk);
      inMemoryCache = response;
      inMemoryCacheTime = now;
      return response;
    }
  }

  try {
    const payload = await discover(workspaceRoot);
    if (payload.available) writeDiskCache(cacheFilePath, payload);
    const response = toResponse(payload);
    inMemoryCache = response;
    inMemoryCacheTime = now;
    return response;
  } catch (err) {
    const disk = readDiskCache(cacheFilePath);
    if (disk) {
      return { ...toResponse(disk), error: err instanceof Error ? err.message : String(err) };
    }
    return {
      available: false,
      cliPath: null,
      total: 0,
      models: [],
      grouped: {},
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Updates opencode.json directly on disk and busts model caches so the change
 * immediately propagates across all OpenCode agent sessions and CLI invocations.
 */
export async function updateOpencodeProjectModel(opts: {
  model: string;
  agentId?: string;
  applyToAll?: boolean;
}): Promise<OpencodeModelsResponse> {
  const workspaceRoot = findWorkspaceRoot();
  const configPath = path.join(workspaceRoot, "opencode.json");
  const cacheFilePath = path.join(workspaceRoot, ".data", "opencode-models-cache.json");

  if (existsSync(configPath)) {
    try {
      const raw = readFileSync(configPath, "utf8");
      const config = JSON.parse(raw);

      if (opts.applyToAll || !opts.agentId) {
        config.model = opts.model;
        for (const key of ["agent", "agents"]) {
          const section = (config as Record<string, unknown>)[key];
          if (section && typeof section === "object") {
            for (const name of Object.keys(section as Record<string, unknown>)) {
              const entry = (section as Record<string, unknown>)[name];
              if (entry && typeof entry === "object") {
                (entry as Record<string, unknown>).model = opts.model;
              }
            }
          }
        }
      } else if (opts.agentId) {
        const section =
          (config.agent as Record<string, unknown> | undefined) ??
          (config.agents as Record<string, unknown> | undefined);
        if (section?.[opts.agentId] && typeof section[opts.agentId] === "object") {
          (section[opts.agentId] as Record<string, unknown>).model = opts.model;
        }
      }

      writeFileSync(configPath, JSON.stringify(config, null, 2), "utf8");
    } catch (e) {
      console.error("[opencode-models] failed to update opencode.json:", e);
    }
  }

  // Bust caches
  inMemoryCache = null;
  inMemoryCacheTime = 0;
  if (existsSync(cacheFilePath)) {
    try {
      unlinkSync(cacheFilePath);
    } catch {
      // ignore
    }
  }

  return getOpencodeModels({ refresh: true });
}
