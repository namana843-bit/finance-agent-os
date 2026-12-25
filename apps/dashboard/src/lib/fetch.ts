/**
 * Where the API lives.
 *
 * Desktop app: the window is served by the Finance Bots server itself, so the API is the
 * page's own origin (whatever port the app picked).
 * Vite dev (port 5173): the UI comes from Vite and the API from the server on 4132.
 */
function computeApiBase(): string {
  const fromEnv =
    typeof process !== "undefined" && (process as unknown as { env?: Record<string, string> }).env?.NEXT_PUBLIC_API_BASE;
  if (fromEnv) return fromEnv;
  if (typeof window !== "undefined" && window.location && window.location.hostname) {
    const { protocol, hostname, port, origin } = window.location;
    if (protocol === "http:" || protocol === "https:") {
      return port === "5173" ? `${protocol}//${hostname}:4132` : origin;
    }
  }
  return "http://localhost:4132";
}

export const API_BASE = computeApiBase();

export async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${res.status} ${res.statusText} ${text}`.trim());
  }
  return res.json() as Promise<T>;
}

export async function postJson<T>(path: string, body: unknown, init?: RequestInit): Promise<T> {
  return fetchJson<T>(path, { ...init, method: "POST", body: JSON.stringify(body) });
}
