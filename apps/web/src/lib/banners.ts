import { type Banner, bannersOf } from "@chitti/core/notices.logic";
import type { NoticesMessage } from "@chitti/core/protocol";
import { useSyncExternalStore } from "react";
import { openAsk } from "./reveal";
import { NOTICES_CAME } from "./store";

const KEY = "chitti-banners";
const IN_VIEW = "chitti-in-view";
const listeners = new Set<() => void>();
const showing = new Map<string, Notification>();
let waiting: Banner[] = [];
let toldAt: number | null = null;

const canShow = "Notification" in window && !/Android/.test(navigator.userAgent);
const inView = () => document.visibilityState === "visible";
const notify = () => {
  for (const listener of listeners) listener();
};

function bannerChoice() {
  if (!isSecureContext) return "insecure";
  if (!canShow) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && localStorage.getItem(KEY) === "on" ? "on" : "off";
}

export async function setBanners(on: boolean) {
  if (on && (await Notification.requestPermission()) !== "granted") return notify();
  localStorage.setItem(KEY, on ? "on" : "off");
  notify();
}

export function useBannerChoice() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    addEventListener("storage", listener);
    return () => {
      listeners.delete(listener);
      removeEventListener("storage", listener);
    };
  }, bannerChoice);
}

function holdView() {
  if (!inView()) return;
  void navigator.locks?.request(IN_VIEW, { mode: "shared" }, async () => {
    if (inView()) await new Promise((left) => document.addEventListener("visibilitychange", left, { once: true }));
  });
}

async function anyTabInView() {
  if (inView()) return true;
  const { held = [] } = await navigator.locks.query();
  return held.some(({ name }) => name === IN_VIEW);
}

function show({ tag, botId, itemId, title, body }: Banner) {
  const banner = new Notification(title, { body, tag, icon: "/icons/icon-192.png" });
  showing.set(tag, banner);
  banner.onclick = () => {
    window.focus();
    banner.close();
    openAsk(botId, itemId);
  };
}

function close(stays: (tag: string) => boolean) {
  for (const [tag, banner] of showing) {
    if (stays(tag)) continue;
    banner.close();
    showing.delete(tag);
  }
}

async function tell(notices: NoticesMessage) {
  waiting = bannersOf(notices);
  const isWaiting = (tag: string) => waiting.some((banner) => banner.tag === tag);
  close(isWaiting);
  const since = toldAt ?? notices.takenAt;
  const fresh = waiting.filter(({ at }) => at > since);
  toldAt = Math.max(since, ...fresh.map(({ at }) => at));
  if (!fresh.length || bannerChoice() !== "on" || (await anyTabInView())) return;
  for (const banner of fresh) if (isWaiting(banner.tag)) show(banner);
}

addEventListener(NOTICES_CAME, (event) => void tell((event as CustomEvent<NoticesMessage>).detail));
addEventListener("pagehide", () => close(() => false));
document.addEventListener("visibilitychange", holdView);
holdView();
if (canShow)
  void navigator.permissions?.query({ name: "notifications" }).then((permission) => {
    permission.onchange = notify;
  });
