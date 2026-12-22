import { useSyncExternalStore } from "react";

export type Route =
  | { name: "home" }
  | { name: "bot"; botId: string; page?: string; thread?: string }
  | { name: "settings" }
  | { name: "routines" }
  | { name: "connections" }
  | { name: "passwords" }
  | { name: "memory"; importId?: string }
  | { name: "usage" }
  | { name: "approvals" }
  | { name: "devices" }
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
  if (pathname === "/settings") return { name: "settings" };
  if (pathname === "/routines") return { name: "routines" };
  if (pathname === "/connections") return { name: "connections" };
  if (pathname === "/passwords") return { name: "passwords" };
  if (pathname === "/memory") return { name: "memory" };
  if (pathname === "/memory/import") return { name: "memory", importId: "new" };
  const memoryImport = /^\/memory\/import\/([\w-]+)\/?$/.exec(pathname);
  if (memoryImport) return { name: "memory", importId: memoryImport[1]! };
  if (pathname === "/usage") return { name: "usage" };
  if (pathname === "/approvals") return { name: "approvals" };
  if (pathname === "/devices") return { name: "devices" };
  return { name: "home" };
}

export const pathOf = (route: Route) =>
  route.name === "home"
    ? "/"
    : route.name === "bot"
      ? `/b/${route.botId}${route.page ? `/page/${encodeURI(route.page)}` : route.thread ? `/thread/${encodeURIComponent(route.thread)}` : ""}`
      : route.name === "memory" && route.importId
        ? `/memory/import${route.importId === "new" ? "" : `/${route.importId}`}`
        : `/${route.name}`;

const listeners = new Set<() => void>();
addEventListener("popstate", () => {
  for (const l of listeners) l();
});

export function navigate(route: Route, replace = false) {
  const path = pathOf(route);
  if (path === location.pathname) return;
  history[replace ? "replaceState" : "pushState"](null, "", path);
  for (const l of listeners) l();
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
