import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const COMMANDS = ["start", "serve", "status", "help", "--help", "-h"];

export interface CliOptions {
  command: "start" | "serve" | "status" | "help";
  port: number;
  dataDir: string;
}

const USAGE = `finance-agent: Finance Bots server

finance-agent start [--port 4132] [--data-dir DIR]   start the server
finance-agent status [--port 4132]                   check a running server
finance-agent help
`;

export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): CliOptions | { error: string } {
  const implicitStart = !argv.length || (argv[0]!.startsWith("--") && argv[0] !== "--help");
  const [command = "start", ...rest] = implicitStart ? ["start", ...argv] : argv;
  if (!COMMANDS.includes(command)) return { error: `unknown command "${command}"` };
  const options: CliOptions = {
    command: command === "--help" || command === "-h" ? "help" : command === "serve" ? "start" : (command as CliOptions["command"]),
    port: Number(env.FINANCE_PORT || env.PORT || 4132),
    dataDir: env.FINANCE_DATA_DIR || join(homedir(), ".finance-agent"),
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const value = () => {
      const v = rest[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(`${arg} needs a value`);
      i += 1;
      return v;
    };
    try {
      if (arg === "--port") options.port = Number(value());
      else if (arg === "--data-dir") options.dataDir = resolve(value());
      else return { error: `unknown option ${arg}` };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) return { error: "--port must be 1-65535" };
  return options;
}

async function health(port: number): Promise<{ status?: string; pid?: number } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok ? ((await res.json()) as { status?: string; pid?: number }) : null;
  } catch {
    return null;
  }
}

export function serverEntry(here = HERE): { command: string; args: string[] } {
  const bundled = join(here, "index.js");
  if (existsSync(bundled)) return { command: process.execPath, args: [bundled] };
  return { command: process.execPath, args: ["--experimental-strip-types", join(here, "index.ts")] };
}

async function runStart(options: CliOptions): Promise<number> {
  if ((await health(options.port))?.status === "ok") {
    console.error(`something already answers on http://127.0.0.1:${options.port}; use --port for another server`);
    return 1;
  }
  const entry = serverEntry();
  const env: NodeJS.ProcessEnv = { ...process.env, FINANCE_DATA_DIR: options.dataDir, FINANCE_PORT: String(options.port), PORT: String(options.port) };
  const child: ChildProcess = spawn(entry.command, entry.args, { env, stdio: "inherit" });
  const stop = () => child.kill("SIGTERM");
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  return new Promise<number>((done) => {
    child.once("error", () => done(1));
    child.once("exit", (code, signal) => done(code ?? (signal === "SIGTERM" || signal === "SIGINT" ? 0 : 1)));
  });
}

async function runStatus(options: CliOptions): Promise<number> {
  const body = await health(options.port);
  if (!body) {
    console.error(`no finance-agent server on http://127.0.0.1:${options.port}`);
    return 1;
  }
  console.log(`finance-agent ${body.status} on :${options.port} (pid ${body.pid ?? "?"})`);
  return 0;
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const parsed = parseArgs(argv);
  if ("error" in parsed) {
    console.error(parsed.error);
    console.error(USAGE);
    return 2;
  }
  if (parsed.command === "help") {
    console.log(USAGE);
    return 0;
  }
  return parsed.command === "status" ? runStatus(parsed) : runStart(parsed);
}
