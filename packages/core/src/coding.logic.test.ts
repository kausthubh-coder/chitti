import { expect, test } from "bun:test";
import { codingAccessOf, mayCodeIn, NEW_CODING_ACCESS, projectsLabel, toggleProject } from "./coding.logic.ts";
import type { T3Thread } from "./protocol.ts";
import { threadCard, threadStage } from "./t3Card.logic.ts";

test("bots that already had coding keep working as before, and newly allowed bots ask first", () => {
  expect(codingAccessOf({})).toEqual({ projects: null, mode: "full-access", unasked: true });
  expect(NEW_CODING_ACCESS).toMatchObject({ unasked: false, mode: "auto" });
});

test("a project limit covers folders inside that project and nothing that only shares its name", () => {
  const access = { ...NEW_CODING_ACCESS, projects: ["kriyan"] };
  expect(["kriyan", "kriyan/apps/web", "kriyan-old", "bank"].map((p) => mayCodeIn(access, p))).toEqual([
    true,
    true,
    false,
    false,
  ]);
  expect(mayCodeIn({ ...access, projects: [] }, "kriyan")).toBe(false);
});

test("turning one project off from all projects leaves the others on", () => {
  const some = toggleProject(NEW_CODING_ACCESS, "bank", ["bank", "krida", "kriyan"]);
  expect(some.projects).toEqual(["krida", "kriyan"]);
  expect(projectsLabel(some)).toBe("krida, kriyan");
  expect(toggleProject(some, "bank", []).projects).toEqual(["bank", "krida", "kriyan"]);
});

const thread: T3Thread = {
  id: "t",
  botId: "cto",
  title: "Fix login",
  project: "kriyan",
  status: "completed",
  waiting: false,
  pr: null,
  updatedAt: "2026-12-21T06:00:00.000Z",
};
const open = { url: "https://github.com/k/kriyan/pull/9", number: 9, state: "open" };
const checks = (passed: number, failed = 0, pending = 0) => ({ passed, failed, pending });

test("a coding card names one state at a time and offers the next step for it", () => {
  const stages: [Partial<T3Thread>, string, string | null][] = [
    [{ status: "running" }, "running", null],
    [{ status: "running", stopAskedAt: 1 }, "stopping", null],
    [{ status: "waiting", waiting: true, ask: { id: "a", kind: "approval", text: "Run" } }, "approval", null],
    [{ planReady: true }, "plan", "build"],
    [{ changes: { files: 2, additions: 3, deletions: 1 } }, "changes", null],
    [{ pr: open, checks: checks(1, 0, 1) }, "checking", null],
    [{ pr: open, checks: checks(1, 1, 1) }, "failing", "continue"],
    [{ pr: open, checks: checks(2), prHold: "draft" }, "draft", null],
    [{ pr: open, checks: checks(2) }, "ready", "merge"],
    [{ pr: { ...open, state: "merged" }, checks: checks(2) }, "merged", null],
    [{ status: "failed", pr: open, checks: checks(2) }, "failed", "continue"],
    [{ status: "interrupted" }, "stopped", "continue"],
    [{}, "done", null],
  ];
  for (const [patch, stage, next] of stages) {
    const t = { ...thread, ...patch };
    expect(threadStage(t)).toBe(stage as ReturnType<typeof threadStage>);
    expect(threadCard(t, 0).next?.action ?? null).toBe(next as never);
  }
});
