import type { CallVoiceState } from "@chitti/core/call.logic";
import { type EventSubscription, requireNativeViewManager, requireOptionalNativeModule } from "expo-modules-core";
import type { ViewProps } from "react-native";
import type { AssistScreen } from "../../src/features/assist/assist.logic";

export type NativeCallState = {
  phase: "idle" | "connecting" | "live" | "error";
  botId: string | null;
  callId: string | null;
  muted: boolean;
  error: string | null;
  noVoice: boolean;
  assistant: boolean;
  generation: number;
  ongoing: boolean;
  reconnecting: boolean;
  held: boolean;
  sound: string | null;
  voice: CallVoiceState;
  activity: string | null;
  heard: string | null;
  saying: string | null;
  running: string | null;
  notice: string | null;
};

export type EnrolResult = "connected" | "pending" | "invalid" | "limited" | "unavailable" | "no-key";
export type PairingResult = "connected" | "pending" | "denied" | "expired" | "unavailable";

export type ScreenPipState = { visible: boolean; active: boolean };

export type UpdateStatus = "prompt" | "needs-prompt" | "installed" | "cancelled" | "failed";

export type NativePhonePlugin = {
  id: string;
  state: "off" | "on" | "needs-access";
  needs: "permission" | "background" | "special" | null;
};

type Native = {
  assistantCalendarPermission(): Promise<{ granted: boolean }>;
  assistantCalendarAdd(title: string, start: number, end: number, allDay: boolean): Promise<string | null>;
  assistantCalendarUndo(id: string, title: string): Promise<boolean>;
  assistantCalendarOpen(id: string): Promise<boolean>;
  assistantHasMicrophone(): boolean;
  assistantStartsInText(): boolean;
  chooseLook(theme: "light" | "dark" | "system"): void;
  assistantClose(botId: string | null): Promise<void>;
  assistantSay(text: string): Promise<boolean>;
  assistantSilence(): Promise<void>;
  assistantVoice(requestId: string, botId: string | null, context: string | null): Promise<void>;
  assistantKeepTalking(generation: number): Promise<string | null>;
  assistantFeedback(action: "open" | "tick" | "pick", strength: number): Promise<void>;
  startCall(botId: string, face: string): number | null;
  answerCall(botId: string, callId: string): void;
  endCall(generation: number): void;
  resumeCall(generation: number): void;
  setCallMuted(generation: number, muted: boolean): void;
  interruptCall(generation: number): void;
  setCallSound(generation: number, id: string): void;
  callNeedsBattery(): boolean;
  callBatteryAsked(open: boolean): void;
  callState(): NativeCallState;
  setScreenPip(width: number, height: number): Promise<void>;
  drawScreenPip(jpeg: string): Promise<void>;
  requestMicrophone(): Promise<{ granted: boolean; status: string }>;
  voiceTakeStart(): Promise<void>;
  voiceTakePause(): Promise<{ uri: string; ms: number }>;
  voiceTakeResume(): Promise<void>;
  voiceTakeClose(keepSound: boolean): Promise<void>;
  voiceCopy(uri: string): Promise<string>;
  voiceTakeStatus(): { recording: boolean; peak: number; ms: number } | null;
  takeAssistRequest(): { id: string; screen: AssistScreen | null; hasScreenshot: boolean } | null;
  discardAssistRequest(id: string): void;
  takeAssistScreenshot(id: string): Promise<string | null>;
  addListener(event: "onCallState", listener: (state: NativeCallState) => void): EventSubscription;
  addListener(
    event: "onVoiceLevel",
    listener: (level: { you: number; bot: number; mic: boolean }) => void,
  ): EventSubscription;
  addListener(event: "onScreenPipChanged", listener: (state: ScreenPipState) => void): EventSubscription;
  addListener(
    event: "onUpdateProgress",
    listener: (progress: { received: number; total: number }) => void,
  ): EventSubscription;
  addListener(event: "onUpdateStatus", listener: (update: { status: UpdateStatus }) => void): EventSubscription;
  addListener(event: "onDeviceRemoved", listener: (device: { server: string }) => void): EventSubscription;
  configure(server: string, scheme: string, enrollmentServer: string | null, fallback: string | null): void;
  enrolledDevice(server: string): string | null;
  deviceRemoved(server: string): boolean;
  enrolDevice(server: string, code: string, name: string): Promise<EnrolResult>;
  devicePairing(server: string): string | null;
  pollDevicePairing(server: string): Promise<PairingResult>;
  cancelDevicePairing(server: string): Promise<null>;
  deviceSession(enrollmentServer: string, rejected: string | null, server: string): Promise<string | null>;
  showNotices(notices: string): void;
  clear(): void;
  takeSharedText(): string | null;
  openLiveUpdateSettings(): boolean;
  phoneConfigure(deviceId: string): void;
  phonePlugins(): NativePhonePlugin[];
  phoneReady(): string[];
  isTestDevice(): boolean;
  phoneEnable(id: string): Promise<unknown>;
  phoneDisable(id: string): void;
  phoneOpenSettings(id: string): boolean;
  phonePull(): void;
  versionCode(): number;
  showUpload(botId: string, text: string): void;
  stopUpload(): void;
  saveFile(source: string, name: string): Promise<"photos" | "downloads">;
  shareFile(source: string, name: string): Promise<void>;
  downloadUpdate(
    url: string,
    sha256: string,
  ): Promise<"ready" | "download-failed" | "checksum-mismatch" | "no-context">;
  installUpdate(sha256: string): Promise<"started" | "needs-permission" | "not-downloaded" | "no-context">;
  showUpdatePrompt(): boolean;
};

export const ChittiNotifications = requireOptionalNativeModule<Native>("ChittiNotifications");

export const AssistantBackdrop = requireNativeViewManager<ViewProps & { captureId?: string; shapePath: string }>(
  "ChittiNotifications",
  "AssistantBackdrop",
);
