/**
 * Where the Finance Bots server lives.
 *
 * On a computer the server runs on the same machine, so the default is <host>:4132.
 * On a phone the server runs somewhere else (a VPS, or the computer itself over a
 * private network), so the app keeps an address the user typed once.
 *
 * The phone never runs the bots: the local CLIs (Claude Code, OpenCode, Gemini CLI, ...)
 * live on the computer. This file only decides which server the app talks to.
 */

const KEY = "fb.serverUrl";

/** Turn what someone typed into a usable base URL: "1.2.3.4:4132" -> "http://1.2.3.4:4132". */
export function normalizeServerUrl(raw: string): string {
  let s = raw.trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  s = s.replace(/\/+$/, "");
  // People paste the health page or an /api path; keep just the origin.
  s = s.replace(/\/(api|api\/desk|api\/health)$/i, "");
  return s;
}

export function getServerUrl(): string {
  try {
    return normalizeServerUrl(localStorage.getItem(KEY) ?? "");
  } catch {
    return "";
  }
}

export function saveServerUrl(raw: string): string {
  const url = normalizeServerUrl(raw);
  try {
    if (url) localStorage.setItem(KEY, url);
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: keep it in memory for this session */
  }
  return url;
}

/** True inside the Android app shell (the Capacitor WebView), false in a browser or installed PWA. */
export function isNativeApp(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; platform?: string } }).Capacitor;
  if (!cap) return false;
  if (typeof cap.isNativePlatform === "function") return cap.isNativePlatform();
  return !!cap.platform && cap.platform !== "web";
}

/** The server base URL the app should talk to. */
export function apiBase(): string {
  const saved = getServerUrl();
  if (saved) return saved;
  if (typeof window !== "undefined" && window.location && window.location.hostname) {
    return `${window.location.protocol}//${window.location.hostname}:4132`;
  }
  return "http://localhost:4132";
}

/** Check a server answers before the user saves it. Returns the version string on success. */
export async function probeServer(raw: string, timeoutMs = 8000): Promise<{ ok: boolean; url: string; detail: string }> {
  const url = normalizeServerUrl(raw);
  if (!url) return { ok: false, url, detail: "Type the server address first." };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/api/health`, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) return { ok: false, url, detail: `Server answered ${res.status}. Check the address and that it is the Finance Bots server.` };
    const body = (await res.json()) as { status?: string; app?: string; version?: string };
    if (body.app && body.app !== "finance-bots") return { ok: false, url, detail: "That address answered, but it is not a Finance Bots server." };
    return { ok: true, url, detail: `Connected to Finance Bots ${body.version ?? ""}`.trim() };
  } catch (e) {
    const msg = e instanceof Error && e.name === "AbortError" ? "No answer within 8 seconds." : "Could not reach that address.";
    return { ok: false, url, detail: `${msg} The server must be running and reachable from this phone.` };
  } finally {
    clearTimeout(timer);
  }
}
