import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

export type Route =
  | { name: "home" }
  | { name: "bot"; botId: string; page?: string; thread?: string; live?: string; routine?: string }
  | { name: "needs" }
  | { name: "settings" }
  | { name: "accounts"; item?: string }
  | { name: "passwords"; item?: string }
  | { name: "rules" }
  | { name: "usage" }
  | { name: "history" }
  | { name: "calls" }
  | { name: "devices" }
  | { name: "screen"; botId: string };

export function parse(pathname: string): Route {
  const page = /^\/b\/([a-z][a-z0-9-]*)\/page\/(.+)$/.exec(pathname);
  if (page) return { name: "bot", botId: page[1]!, page: decodeURIComponent(page[2]!) };
  const thread = /^\/b\/([a-z][a-z0-9-]*)\/thread\/([^/]+)$/.exec(pathname);
  if (thread) return { name: "bot", botId: thread[1]!, thread: decodeURIComponent(thread[2]!) };
  const live = /^\/b\/([a-z][a-z0-9-]*)\/live\/([A-Za-z0-9-]+)$/.exec(pathname);
  if (live) return { name: "bot", botId: live[1]!, live: live[2]! };
  const routine = /^\/b\/([a-z][a-z0-9-]*)\/routine\/([^/]+)$/.exec(pathname);
  if (routine) return { name: "bot", botId: routine[1]!, routine: decodeURIComponent(routine[2]!) };
  const bot = /^\/b\/([a-z][a-z0-9-]*)\/?$/.exec(pathname);
  if (bot) return { name: "bot", botId: bot[1]! };
  const screen = /^\/screen\/([a-z][a-z0-9-]*)\/?$/.exec(pathname);
  if (screen) return { name: "screen", botId: screen[1]! };
  const item = /^\/(accounts|passwords)\/([^/]+)$/.exec(pathname);
  if (item) return { name: item[1] as "accounts" | "passwords", item: decodeURIComponent(item[2]!) };
  const [, name = ""] = pathname.split("/");
  if (name === "connections") return { name: "accounts" };
  if (name === "approvals" || name === "activity") return { name: "history" };
  if (
    name === "needs" ||
    name === "settings" ||
    name === "accounts" ||
    name === "passwords" ||
    name === "rules" ||
    name === "usage" ||
    name === "history" ||
    name === "calls" ||
    name === "devices"
  )
    return { name };
  return { name: "home" };
}

export const pathOf = (route: Route) =>
  route.name === "home"
    ? "/"
    : route.name === "bot"
      ? `/b/${route.botId}${route.page ? `/page/${encodeURI(route.page)}` : route.thread ? `/thread/${encodeURIComponent(route.thread)}` : route.live ? `/live/${route.live}` : route.routine ? `/routine/${encodeURIComponent(route.routine)}` : ""}`
      : `/${route.name}${"item" in route && route.item ? `/${encodeURIComponent(route.item)}` : ""}`;

const listeners = new Set<() => void>();
addEventListener("popstate", () => {
  for (const l of listeners) l();
});

const depthOf = (route: Route) =>
  route.name === "home"
    ? 0
    : route.name === "settings" ||
        route.name === "needs" ||
        (route.name === "bot" && !route.page && !route.thread && !route.live && !route.routine)
      ? 1
      : "item" in route && route.item
        ? 3
        : 2;

const slides = matchMedia("(max-width: 700px) and (prefers-reduced-motion: no-preference)");

export function navigate(route: Route, replace = false) {
  const path = pathOf(route);
  if (path === location.pathname) return;
  const by = depthOf(route) - depthOf(parse(location.pathname));
  const go = () => {
    history[replace ? "replaceState" : "pushState"](null, "", path);
    for (const l of listeners) l();
  };
  if (!by || !slides.matches || !document.startViewTransition) return go();
  document.documentElement.dataset.slide = by > 0 ? "in" : "out";
  document
    .startViewTransition(() => flushSync(go))
    .finished.finally(() => {
      delete document.documentElement.dataset.slide;
    });
}

let cached = { path: "", route: parse("/") as Route };
export function useRoute(): Route {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => {
      if (cached.path !== location.pathname) cached = { path: location.pathname, route: parse(location.pathname) };
      return cached.route;
    },
  );
}
