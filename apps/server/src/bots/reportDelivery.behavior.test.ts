import { expect } from "bun:test";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { afterConcurrentTest, concurrentTest as test } from "../testFixtures.ts";
import { botFolder } from "./folders.ts";

async function until(check: () => boolean) {
  const end = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > end) throw new Error("Report delivery did not settle");
    await Bun.sleep(5);
  }
}

function fixture(report?: (message: string) => void) {
  const home = mkdtempSync(join(tmpdir(), "chitti-reports-"));
  const manager = new FakeHarness("claude", 1);
  const worker = new FakeHarness("codex", 1);
  const app = createChitti({
    home,
    sharedSkills: join(home, "shared"),
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude: manager, codex: worker },
    manager: "opus",
    answerRetryMs: 50,
    report,
  });
  afterConcurrentTest(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  expect(app.dispatch("created", { type: "bot.create", id: "orders", about: "", apps: [] }).ok).toBe(true);
  const state = () => app.log.state().bots.orders!;
  return { app, manager, worker, home, state };
}

test("an unaccepted worker report is new when it reaches the manager after the current turn", async () => {
  const { app, manager, state } = fixture();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const original = manager.run.bind(manager);
  const read: string[] = [];
  manager.run = async (request, emit) => {
    read.push(request.text);
    if (read.length > 1) return original(request, emit);
    emit({ type: "session", session: "active" });
    started.resolve();
    await finish.promise;
    return { session: "active", status: "completed", error: null };
  };
  let rejected = 0;
  manager.steer = async () => {
    rejected++;
    return false;
  };
  try {
    expect(app.dispatch("begin", { type: "chat.send", botId: "orders", text: "Check the order" }).ok).toBe(true);
    await started.promise;
    await app.runner.work("orders", { task: "Inspect the receipt", model: "sol" });
    await until(() => rejected === 1);
  } finally {
    finish.resolve();
  }
  await until(() => read.length > 1 && !state().turn);
  expect(read).toHaveLength(2);
  expect(read[1]).toContain("Inspect the receipt");
  expect(read[1]).not.toContain("Recovered worker report");
  expect(read[1]).not.toContain("previous attempt");
  expect(state().queue ?? []).toHaveLength(0);
});

for (const temporary of [true, false]) {
  test(
    temporary
      ? "a report survives a temporary manager startup failure"
      : "a lasting setup failure stops after bounded retries and leaves the worker result visible",
    async () => {
      const failures: number[] = [];
      let restore: (() => void) | undefined;
      const { app, manager, worker, home, state } = fixture((message) => {
        if (!message.includes("turn for orders crashed")) return;
        failures.push(Date.now());
        if (failures.length >= 4) restore?.();
      });
      const run = worker.run.bind(worker);
      worker.run = async (req, emit) => {
        const result = await run(req, emit);
        const target = join(botFolder(home, "orders"), ".claude");
        renameSync(target, `${target}-saved`);
        writeFileSync(target, "Unavailable");
        restore = () => {
          rmSync(target);
          renameSync(`${target}-saved`, target);
          restore = undefined;
        };
        return result;
      };
      await app.runner.work("orders", { task: "Check the receipt", model: "sol" });
      await until(() => failures.length > 0);
      if (temporary) restore?.();
      await until(() => !state().turn && !state().queue?.length);
      expect(failures).toHaveLength(temporary ? 1 : 3);
      expect(manager.heard).toHaveLength(temporary ? 1 : 0);
      expect(state().recentWork?.some((w) => w.task === "Check the receipt" && w.status === "completed")).toBe(true);
      if (temporary) expect(manager.heard[0]).toContain("Check the receipt");
      else expect(state().items.filter((i) => i.kind === "error" && i.text.includes("worker"))).toHaveLength(1);
    },
  );
}
