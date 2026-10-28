export type UpdatePhase =
  | "idle"
  | "checking"
  | "check-failed"
  | "up-to-date"
  | "downloading"
  | "download-failed"
  | "ready"
  | "installing"
  | "confirm"
  | "needs-permission"
  | "cancelled"
  | "install-failed";

export type UpdateAction = "download" | "install" | "prompt" | null;

export type UpdateView = { note: string; label: string; action: UpdateAction };

export const releasePage = (version: string) => `https://github.com/kausthubh-coder/chitti/releases/tag/v${version}`;

export const offersGitHub = (phase: UpdatePhase) =>
  phase === "download-failed" || phase === "install-failed" || phase === "cancelled";

export function updateView(phase: UpdatePhase, bytes: number, received: number): UpdateView {
  const mb = (n: number) => Math.round(n / 1_000_000);
  switch (phase) {
    case "downloading": {
      const pct = bytes > 0 ? Math.min(99, Math.floor((received / bytes) * 100)) : 0;
      return { note: `Downloading, ${pct}% of ${mb(bytes)} MB`, label: "Downloading", action: null };
    }
    case "download-failed":
      return { note: "The download stopped. Tap Retry.", label: "Retry", action: "download" };
    case "ready":
      return { note: "Downloaded. Tap Update to install it.", label: "Update", action: "install" };
    case "installing":
      return { note: "Installing…", label: "Installing", action: null };
    case "confirm":
      return { note: "Confirm in Android's prompt. Closed it? Tap Install.", label: "Install", action: "prompt" };
    case "needs-permission":
      return { note: "Allow installs from Chitti, then tap Update.", label: "Update", action: "install" };
    case "cancelled":
      return { note: "Update cancelled. It's still downloaded.", label: "Update", action: "install" };
    case "install-failed":
      return { note: "Android couldn't install it. Tap Update to try again.", label: "Update", action: "install" };
    default:
      return { note: `${mb(bytes)} MB from the Mac`, label: "Download", action: "download" };
  }
}
