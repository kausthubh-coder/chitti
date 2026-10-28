import { type EventSubscription, requireOptionalNativeModule } from "expo-modules-core";

export type NativeCallState = {
  phase: "idle" | "connecting" | "live" | "error";
  botId: string | null;
  callId: string | null;
  muted: boolean;
  speaker: boolean;
  error: string | null;
};

export type NativePhonePlugin = {
  id: string;
  state: "off" | "on" | "needs-access";
  needs: "permission" | "background" | "special" | null;
};

type Native = {
  startCall(botId: string, color: string, blob: number): void;
  answerCall(botId: string, callId: string): void;
  endCall(): void;
  setCallMuted(muted: boolean): void;
  setCallSpeaker(speaker: boolean): void;
  callState(): NativeCallState;
  requestMicrophone(): Promise<{ granted: boolean; status: string }>;
  addListener(event: "onCallState", listener: (state: NativeCallState) => void): EventSubscription;
  configure(server: string, scheme: string): void;
  showActivity(data: Record<string, string>): void;
  showAlert(data: Record<string, string>): void;
  showMessage(data: Record<string, string>): void;
  clear(): void;
  takeSharedText(): string | null;
  setBotOnScreen(botId: string | null): void;
  openLiveUpdateSettings(): boolean;
  phoneConfigure(deviceId: string): void;
  phonePlugins(): NativePhonePlugin[];
  phoneReady(): string[];
  phoneEnable(id: string): Promise<unknown>;
  phoneDisable(id: string): void;
  phoneOpenSettings(id: string): boolean;
  phonePull(): void;
  versionCode(): number;
  installUpdate(
    url: string,
    sha256: string,
  ): Promise<"started" | "needs-permission" | "download-failed" | "checksum-mismatch" | "no-context">;
};

export const ChittiNotifications = requireOptionalNativeModule<Native>("ChittiNotifications");
