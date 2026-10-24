import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

const googleServices =
  process.env.ANDROID_GOOGLE_SERVICES_FILE ?? join(homedir(), ".chitti", "secrets", "google-services.json");

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    ...(existsSync(googleServices) ? { googleServicesFile: googleServices } : {}),
  },
  extra: {
    ...config.extra,
    server: process.env.CHITTI_SERVER ?? "https://chitti.taile36082.ts.net",
  },
});
