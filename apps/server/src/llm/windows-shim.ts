import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize } from "node:path";

/**
 * Windows npm-shim resolution.
 *
 * `npm install -g <cli>` on Windows does not put a real executable on PATH.
 * It creates three shims in %APPDATA%\npm:
 *   <cmd>       a POSIX shell script (Git Bash)
 *   <cmd>.cmd   a cmd.exe batch wrapper
 *   <cmd>.ps1   a PowerShell wrapper
 *
 * Node's spawn() cannot execute ANY of these without a shell:
 *   - the extensionless script and .ps1 fail with ENOENT,
 *   - .cmd/.bat fail with EINVAL since Node 18.20/20.12 (CVE-2024-27980).
 *
 * The shim files all point at the real program inside
 * %APPDATA%\npm\node_modules\<pkg>\... — either a native .exe (opencode,
 * claude) or a .js entry (gemini). This module parses the shim, finds that
 * target, and returns how to spawn it directly, so no shell is ever needed
 * and prompt text never touches a command line.
 */

export interface WindowsSpawnTarget {
  command: string;
  argsPrefix: string[];
}

/**
 * Extract the node_modules-relative target path from shim text.
 * Handles the classic npm .cmd format, the modern npm v9+ .cmd format,
 * and the extensionless POSIX sh shim. Returns null when nothing matches.
 */
export function parseNpmShimTarget(shimText: string): string | null {
  if (typeof shimText !== "string" || shimText.length === 0) return null;
  // Every npm shim references its real program as a quoted absolute-ish path
  // built from the shim's own directory, e.g.:
  //   "%~dp0\node_modules\opencode-ai\bin\opencode.exe"   (classic .cmd)
  //   "%dp0%\node_modules\gemini-cli\bundle\gemini.js"     (npm v9+ .cmd)
  //   "$basedir/node_modules/<pkg>/<entry>"                (POSIX sh shim)
  const quoted = /"([^"\r\n]*node_modules[\\/][^"\r\n]+?)"/.exec(shimText);
  const raw = quoted?.[1] ?? unquotedShimTarget(shimText);
  if (!raw) return null;
  // Strip the shim-directory placeholder, keep the path relative to it.
  const rel = raw
    .replace(/^%(?:~dp0|dp0%)[\\/]?/i, "")
    .replace(/^\$basedir[\\/]?/i, "")
    .trim();
  if (!rel.toLowerCase().startsWith("node_modules")) return null;
  return rel;
}

/** Fallback for shims that reference the target without quotes. */
function unquotedShimTarget(shimText: string): string | null {
  const m = /(?:%~dp0%?|%dp0%|\$basedir)?[\\/]?(node_modules[\\/][^&|\r\n]+?\.(?:exe|js|mjs|cjs|cmd))\b/i.exec(shimText);
  return m?.[1] ?? null;
}

/**
 * Given the path `where <cmd>` returned on Windows (an npm shim), resolve the
 * real program it wraps. Returns null when the path is not a parseable shim
 * (e.g. a real .exe already, or an unknown layout) — callers then keep their
 * existing behavior.
 */
export async function resolveWindowsSpawnTarget(shimPath: string): Promise<WindowsSpawnTarget | null> {
  if (process.platform !== "win32") return null;
  const candidates = /\.(cmd|bat|ps1)$/i.test(shimPath)
    ? [shimPath]
    : [`${shimPath}.cmd`, shimPath];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    let text: string;
    try {
      text = await readFile(candidate, "utf8");
    } catch {
      continue;
    }
    const rel = parseNpmShimTarget(text);
    if (!rel) continue;
    const target = normalize(join(dirname(candidate), rel));
    if (!existsSync(target)) continue;
    if (/\.exe$/i.test(target)) {
      // Native binary: spawn it directly, no shell, no node.
      return { command: target, argsPrefix: [] };
    }
    // JavaScript entry: run it with the Node already running this server.
    return { command: process.execPath, argsPrefix: [target] };
  }
  return null;
}

/** True for paths Node cannot spawn on Windows without a shell. */
export function isWindowsShellWrapper(commandPath: string): boolean {
  return process.platform === "win32" && /\.(cmd|bat)$/i.test(commandPath);
}
