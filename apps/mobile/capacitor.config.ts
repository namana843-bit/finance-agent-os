import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Finance Bots for Android.
 *
 * The web assets are the same desk UI the desktop app shows (apps/dashboard/dist).
 * The app has no engine of its own: it talks to a Finance Bots server on a computer,
 * whose address the user sets once on the first screen.
 */
const config: CapacitorConfig = {
  appId: "com.naman.financebots",
  appName: "Finance Bots",
  webDir: "../dashboard/dist",
  android: {
    // The server is reached over plain HTTP on a LAN or Tailscale address, so the
    // WebView has to be allowed to talk to it. See README for the safe setup.
    allowMixedContent: true,
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
