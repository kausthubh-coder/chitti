import { type EventSubscription, requireOptionalNativeModule } from "expo-modules-core";
import type { AssistScreen } from "../../src/features/assist/assist.logic";

export type NativeCallState = {
  phase: "idle" | "connecting" | "live" | "error";
  botId: string | null;
  callId: string | null;
  muted: boolean;
  speaker: boolean;
  error: string | null;
};

export type EnrolResult = "connected" | "invalid" | "limited" | "unavailable" | "no-key";

export type ScreenPipState = { visible: boolean; active: boolean };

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
  setScreenPip(width: number, height: number): Promise<void>;
  drawScreenPip(jpeg: string): Promise<void>;
  requestMicrophone(): Promise<{ granted: boolean; status: string }>;
  takeAssistRequest(): { id: string; screen: AssistScreen | null; hasScreenshot: boolean } | null;
  discardAssistRequest(id: string): void;
  takeAssistScreenshot(id: string): Promise<string | null>;
  addListener(event: "onAssist", listener: () => void): EventSubscription;
  addListener(event: "onCallState", listener: (state: NativeCallState) => void): EventSubscription;
  addListener(event: "onScreenPipChanged", listener: (state: ScreenPipState) => void): EventSubscription;
  addListener(
    event: "onUpdateProgress",
    listener: (progress: { received: number; total: number }) => void,
  ): EventSubscription;
  addListener(event: "onUpdateStatus", listener: (update: { status: UpdateStatus }) => void): EventSubscription;
  addListener(event: "onDeviceRemoved", listener: (device: { server: string }) => void): EventSubscription;
  configure(server: string, scheme: string, enrollmentServer: string | null): void;
  enrolledDevice(server: string): string | null;
  deviceRemoved(server: string): boolean;
  enrolDevice(server: string, code: string, name: string): Promise<EnrolResult>;
  deviceSession(enrollmentServer: string, rejected: string | null, server: string): Promise<string | null>;
  showActivity(data: Record<string, string>): void;
  showAlert(data: Record<string, string>): void;
  cancelAlert(itemId: string): void;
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
