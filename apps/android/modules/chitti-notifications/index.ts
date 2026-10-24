import { requireOptionalNativeModule } from "expo-modules-core";

type Native = {
  configure(server: string, scheme: string): void;
  showActivity(data: Record<string, string>): void;
  showAlert(data: Record<string, string>): void;
  clear(): void;
  takeSharedText(): string | null;
  setBotOnScreen(botId: string | null): void;
  openLiveUpdateSettings(): boolean;
};

export const ChittiNotifications = requireOptionalNativeModule<Native>("ChittiNotifications");
