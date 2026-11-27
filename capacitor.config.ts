import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Android app (APK) wrapping the same React app. The app loads the Munim
 * server at MUNIM_SERVER_URL (set when running `npx cap sync`), e.g. the live
 * HTTPS link, or http://<your-laptop-LAN-IP>:3000 for local testing.
 */
const serverUrl = process.env.MUNIM_SERVER_URL;

const config: CapacitorConfig = {
  appId: "in.munim.khata",
  appName: "Munim",
  webDir: "web/dist",
  ...(serverUrl ? { server: { url: serverUrl, cleartext: serverUrl.startsWith("http://") } } : {}),
  android: { allowMixedContent: false },
};

export default config;
