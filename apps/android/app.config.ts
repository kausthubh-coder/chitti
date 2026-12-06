import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

import servers from "./servers.json";

const googleServices =
  process.env.ANDROID_GOOGLE_SERVICES_FILE ?? join(homedir(), ".chitti", "secrets", "google-services.json");

const release = process.env.CHITTI_RELEASE === "1";
const server = process.env.CHITTI_SERVER ?? (release ? servers.publicServer : null);
const deviceServer = !release && process.env.CHITTI_DEVICE_AUTH === "1" ? server : null;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    ...(existsSync(googleServices) ? { googleServicesFile: googleServices } : {}),
  },
  extra: {
    ...config.extra,
    ...(server ? { server } : {}),
    ...(deviceServer ? { deviceServer } : {}),
  },
});
