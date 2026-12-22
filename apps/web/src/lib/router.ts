import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

export type Route =
  | { name: "home" }
  | { name: "bot"; botId: string; page?: string; thread?: string }
  | { name: "settings" }
  | { name: "routines" }
  | { name: "passwords" }
  | { name: "usage" }
  | { name: "approvals" }
  | { name: "devices" }
  | { name: "activity" }
  | { name: "screen"; botId: string };

export function parse(pathname: string): Route {
  const page = /^\/b\/([a-z][a-z0-9-]*)\/page\/(.+)$/.exec(pathname);
  if (page) return { name: "bot", botId: page[1]!, page: decodeURIComponent(page[2]!) };
  const thread = /^\/b\/([a-z][a-z0-9-]*)\/thread\/([^/]+)$/.exec(pathname);
  if (thread) return { name: "bot", botId: thread[1]!, thread: decodeURIComponent(thread[2]!) };
  const bot = /^\/b\/([a-z][a-z0-9-]*)\/?$/.exec(pathname);
  if (bot) return { name: "bot", botId: bot[1]! };
  const screen = /^\/screen\/([a-z][a-z0-9-]*)\/?$/.exec(pathname);
  if (screen) return { name: "screen", botId: screen[1]! };
  if (pathname === "/settings" || pathname === "/connections") return { name: "settings" };
  if (pathname === "/routines") return { name: "routines" };
  if (pathname === "/passwords") return { name: "passwords" };
  if (pathname === "/usage") return { name: "usage" };
  if (pathname === "/approvals") return { name: "approvals" };
  if (pathname === "/devices") return { name: "devices" };
  if (pathname === "/activity") return { name: "activity" };
  return { name: "home" };
}

export const pathOf = (route: Route) =>
  route.name === "home"
    ? "/"
    : route.name === "bot"
      ? `/b/${route.botId}${route.page ? `/page/${encodeURI(route.page)}` : route.thread ? `/thread/${encodeURIComponent(route.thread)}` : ""}`
      : `/${route.name}`;

const listeners = new Set<() => void>();
addEventListener("popstate", () => {
  for (const l of listeners) l();
});

const depthOf = (route: Route) =>
  route.name === "home"
    ? 0
    : route.name === "settings" || (route.name === "bot" && !route.page && !route.thread)
      ? 1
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
