import { type EventSubscription, requireOptionalNativeModule } from "expo-modules-core";

export type NativeCallState = {
  phase: "idle" | "connecting" | "live" | "error";
  botId: string | null;
  callId: string | null;
  muted: boolean;
  speaker: boolean;
  error: string | null;
};

export type UpdateStatus = "prompt" | "needs-prompt" | "installed" | "cancelled" | "failed";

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
  addListener(
    event: "onUpdateProgress",
    listener: (progress: { received: number; total: number }) => void,
  ): EventSubscription;
  addListener(event: "onUpdateStatus", listener: (update: { status: UpdateStatus }) => void): EventSubscription;
  addListener(event: "onDeviceRemoved", listener: (device: { server: string }) => void): EventSubscription;
  configure(server: string, scheme: string, deviceAuth: boolean): void;
  createKey(server: string): Promise<void>;
  publicKeySpki(server: string): Promise<string>;
  sign(server: string, challenge: string): Promise<string>;
  enrolledDevice(server: string): string | null;
  enrolDevice(server: string, code: string, name: string): Promise<"connected" | "invalid" | "limited" | "unavailable">;
  deviceSession(server: string, rejected: string | null): Promise<string | null>;
  showActivity(data: Record<string, string>): void;
  showAlert(data: Record<string, string>): void;
  showMessage(data: Record<string, string>): void;
  clear(): void;
  takeSharedText(): string | null;
  setBotOnScreen(botId: string | null): void;
  markRead(botId: string, seq: number): void;
  openLiveUpdateSettings(): boolean;
  phoneConfigure(deviceId: string): void;
  phonePlugins(): NativePhonePlugin[];
  phoneReady(): string[];
  phoneEnable(id: string): Promise<unknown>;
  phoneDisable(id: string): void;
  phoneOpenSettings(id: string): boolean;
  phonePull(): void;
  versionCode(): number;
  downloadUpdate(
    url: string,
    sha256: string,
  ): Promise<"ready" | "download-failed" | "checksum-mismatch" | "no-context">;
  installUpdate(sha256: string): Promise<"started" | "needs-permission" | "not-downloaded" | "no-context">;
  showUpdatePrompt(): boolean;
};

export const ChittiNotifications = requireOptionalNativeModule<Native>("ChittiNotifications");
