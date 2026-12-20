import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { NOTE_IDLE_MS } from "./notes.logic.ts";

for (const start of ["Create and send", "chat after setup"]) {
  test(`a new bot learns from ${start} even across restart`, async () => {
    const home = mkdtempSync(join(tmpdir(), "chitti-first-memory-"));
    const botId = "trains";
    const text = "For train trips I prefer a direct route from Durham.";
    const prompts: string[] = [];
    let itemId = "";
    const open = () =>
      createChitti({
        home,
        sharedSkills: join(home, "skills"),
        toolsBaseUrl: "http://127.0.0.1:1",
        harnesses: { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
        ask: async (prompt) => {
          prompts.push(prompt);
          return JSON.stringify({
            facts: [{ kind: "preference", text, said: true, itemId, quote: text, scope: "bot" }],
          });
        },
      });
    let app = open();
    try {
      const initial = start === "Create and send";
      const receipt = app.dispatch(crypto.randomUUID(), {
        type: "bot.create",
        id: botId,
        about: "Plan train trips",
        apps: [],
        firstRequest: initial ? text : undefined,
      });
      expect(receipt.ok).toBe(true);
      if (!initial) expect(app.dispatch(crypto.randomUUID(), { type: "chat.send", botId, text }).ok).toBe(true);
      const bot = () => app.log.state().bots[botId]!;
      const end = Date.now() + 2500;
      while (
        bot().turn ||
        bot().queue?.length ||
        app.runner.isRunning(botId) ||
        !bot().items.some((i) => i.kind === "bot")
      ) {
        if (Date.now() > end) throw new Error("First request did not finish");
        await Bun.sleep(10);
      }
      itemId = bot().items.find((i) => i.kind === "user")!.id;
      await app.close();
      app = open();
      expect(await app.takeNotes(Date.now())).toBe(0);
      expect(prompts).toHaveLength(0);
      const later = Date.now() + NOTE_IDLE_MS + 1000;
      expect(await app.takeNotes(later)).toBe(1);
      expect(prompts[0]).toContain(text);
      expect(Object.values(app.log.state().facts)).toMatchObject([
        { text, scope: botId, source: `your preference in chat [${itemId}]` },
      ]);
      expect(await app.takeNotes(later + NOTE_IDLE_MS)).toBe(0);
      expect(prompts).toHaveLength(1);
    } finally {
      await app.close();
      rmSync(home, { recursive: true, force: true });
    }
  });
}
