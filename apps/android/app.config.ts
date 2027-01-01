import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

const googleServices =
  process.env.ANDROID_GOOGLE_SERVICES_FILE ?? join(homedir(), ".chitti", "secrets", "google-services.json");

const release = process.env.CHITTI_RELEASE === "1";
export default ({ config }: ConfigContext): ExpoConfig => {
  const tailscaleServer = process.env.CHITTI_PUBLIC_URL?.trim();
  if (release && !tailscaleServer)
    throw new Error("Set CHITTI_PUBLIC_URL to the Tailscale HTTPS origin for Android releases.");
  const server = process.env.CHITTI_SERVER ?? (release ? config.extra?.publicServer : null);
  const deviceServer = !release && process.env.CHITTI_DEVICE_AUTH === "1" ? server : null;
  return {
    ...(config as ExpoConfig),
    android: {
      ...config.android,
      ...(existsSync(googleServices) ? { googleServicesFile: googleServices } : {}),
    },
    extra: {
      ...config.extra,
      ...(tailscaleServer ? { tailscaleServer } : {}),
      ...(server ? { server } : {}),
      ...(deviceServer ? { deviceServer } : {}),
    },
  };
};
