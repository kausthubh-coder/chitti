import { expect, test } from "bun:test";
import type { Limits } from "../harness/harness.ts";
import { type RouteInput, route } from "./router.logic.ts";

const base: RouteInput = { text: "", current: null, prefers: null, limits: {}, available: ["codex", "claude"] };
const full = (harness: "codex" | "claude", usedPercent: number): Limits => ({
  harness,
  windows: [{ id: "primary", label: "weekly", usedPercent, resetsAt: null }],
  blocked: false,
  at: 0,
});

test("chores and browsing go to Codex; writing and planning go to Claude", () => {
  expect(route({ ...base, text: "Renew kausthubh.dev on Cloudflare before it lapses" }).harness).toBe("codex");
  expect(route({ ...base, text: "Find me a laptop stand under $40 on Amazon" }).harness).toBe("codex");
  expect(route({ ...base, text: "Draft a reply to Professor Lee's email" }).harness).toBe("claude");
  expect(route({ ...base, text: "Help me plan my week and outline the essay" }).harness).toBe("claude");
});

test("a message with no clear task stays with the harness already in use", () => {
  expect(route({ ...base, text: "thanks! sounds good", current: "claude" })).toEqual({
    harness: "claude",
    reason: "sticky",
  });
  expect(route({ ...base, text: "ok", current: null, prefers: "claude" })).toEqual({
    harness: "claude",
    reason: "default",
  });
});

test("either takes over when the other nears its limit, but not when both are near", () => {
  const text = "Book a dentist cleaning next week";
  expect(route({ ...base, text, limits: { codex: full("codex", 93) } })).toEqual({
    harness: "claude",
    reason: "limit",
  });
  expect(route({ ...base, text, limits: { codex: full("codex", 93), claude: full("claude", 95) } }).harness).toBe(
    "codex",
  );
  expect(route({ ...base, text, limits: { codex: full("codex", 60) } }).harness).toBe("codex");
});
