const { app, BrowserWindow, shell, dialog } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

/**
 * Finance Bots desktop shell.
 *
 * Packaged: this process starts the bundled Finance Bots server (same code as `pnpm dev:server`,
 * bound to 127.0.0.1 only) as a child process, waits for its health check, then opens the window
 * on that server's origin. One double-click, no terminal, no Chrome tab.
 *
 * Dev: `ELECTRON_START_URL` (e.g. http://localhost:5173) is used as-is, and nothing is spawned.
 */

const DEFAULT_PORT = Number(process.env.FINANCE_PORT || 4132);
const HEALTH_TIMEOUT_MS = 30000;

let mainWindow = null;
let serverChild = null;
let serverLog = null;
let quitting = false;

function firstExisting(paths) {
  for (const candidate of paths) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** The bundled server entry (resources/server/server.mjs when packaged). */
function serverEntry() {
  const candidates = [];
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, "server", "server.mjs"));
  candidates.push(path.join(__dirname, "..", "dist-server", "server.mjs"));
  return firstExisting(candidates);
}

/** The built dashboard (resources/ui when packaged). */
function uiDir() {
  const candidates = [];
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, "ui"));
  candidates.push(path.join(__dirname, "..", "dist"));
  const dir = firstExisting(candidates.map((candidate) => path.join(candidate, "index.html")));
  return dir ? path.dirname(dir) : null;
}

async function health(port) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const body = await res.json();
    return body && body.app === "finance-bots" ? body : null;
  } catch {
    return null;
  }
}

function portFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "127.0.0.1");
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function startServer(port, ui) {
  const entry = serverEntry();
  if (!entry) return null;
  serverLog = path.join(app.getPath("userData"), "server.log");
  const log = fs.createWriteStream(serverLog, { flags: "a" });
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    HOST: "127.0.0.1",
    FINANCE_PORT: String(port),
    PORT: String(port),
    FINANCE_DESKTOP: "1",
  };
  if (ui) env.FINANCE_UI_DIR = ui;

  const child = spawn(process.execPath, [entry], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.on("exit", (code, signal) => {
    if (!quitting) console.error(`[finance-bots] server exited code=${code} signal=${signal}`);
  });
  serverChild = child;
  return child;
}

function stopServer() {
  const child = serverChild;
  serverChild = null;
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      child.kill();
    }
  } catch {
    /* best effort */
  }
}

async function waitForServer(port) {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const body = await health(port);
    if (body) return body;
    if (!serverChild || serverChild.exitCode !== null) return null;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}

function createWindow(target) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 720,
    title: "Finance Bots",
    backgroundColor: "#0a0a0a",
    show: false,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  if (/^https?:/.test(target)) {
    mainWindow.loadURL(target);
  } else {
    mainWindow.loadFile(target);
  }

  mainWindow.once("ready-to-show", () => {
    if (mainWindow) mainWindow.show();
  });

  // External links open in the default browser, never inside the app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

/** Work out what the window should load, starting the bundled server when there is one. */
async function resolveTarget() {
  const devUrl = process.env.ELECTRON_START_URL;
  if (devUrl) return devUrl;

  const ui = uiDir();
  const entry = serverEntry();

  if (entry) {
    // A server already running for this app (another window, or a leftover one) is reused.
    const running = await health(DEFAULT_PORT);
    if (running) return `http://127.0.0.1:${DEFAULT_PORT}`;

    const port = (await portFree(DEFAULT_PORT)) ? DEFAULT_PORT : await freePort();
    startServer(port, ui);
    const started = await waitForServer(port);
    if (started) return `http://127.0.0.1:${port}`;

    dialog.showErrorBox(
      "Finance Bots could not start",
      `The local server did not answer on 127.0.0.1:${port}.\n\nLog: ${serverLog ?? "(none)"}`,
    );
    return null;
  }

  // No bundled server (dev checkout without a desktop build): keep the old behaviour.
  const distIndex = ui ? path.join(ui, "index.html") : null;
  return distIndex ?? "http://localhost:5173";
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const target = await resolveTarget();
    if (target) createWindow(target);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void resolveTarget().then((next) => {
          if (next) createWindow(next);
        });
      }
    });
  });
}

app.on("before-quit", () => {
  quitting = true;
  stopServer();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("will-quit", stopServer);
