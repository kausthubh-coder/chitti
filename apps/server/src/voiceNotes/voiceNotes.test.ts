import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { botFolder } from "../bots/folders.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { Speak } from "./voiceNotes.ts";

const WAVE = [0.2, 1, 0.4];

async function withBot(
  speak: Speak,
  run: (send: (words: string) => Promise<string>, app: ReturnType<typeof createChitti>, home: string) => Promise<void>,
) {
  const home = mkdtempSync(join(tmpdir(), "chitti-voice-note-"));
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude: new FakeHarness("claude"), codex: new FakeHarness("codex") },
    speakVoiceNote: speak,
  });
  try {
    app.dispatch("new", { type: "bot.create", id: "inbox", job: "", apps: [] });
    app.dispatch("voice", {
      type: "bot.update",
      botId: "inbox",
      patch: { voiceSettings: { voice: "vale", speed: "faster", language: "auto" } },
    });
    const { url, token } = app.gateway.endpoint("inbox", "manager");
    await run(
      async (words) => {
        const response = await app.gateway.handle(
          new Request(url, {
            method: "POST",
            headers: { authorization: `Bearer ${token}` },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: "send_voice_note", arguments: { words } },
            }),
          }),
        );
        return ((await response.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
      },
      app,
      home,
    );
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
}

const notes = (app: ReturnType<typeof createChitti>) =>
  app.log.state().bots.inbox!.items.flatMap((item) => (item.kind === "bot" && item.voiceNote ? [item] : []));

test("a voice note is spoken in the bot's voice and posted with its words, length and wave", async () => {
  const jobs: unknown[] = [];
  const speak: Speak = async (job, m4a) => {
    jobs.push(job);
    writeFileSync(m4a, "sound");
    return { ms: 61_400, wave: WAVE };
  };
  await withBot(speak, async (send, app, home) => {
    expect(await send("**Good morning.** See https://x.com/a for more.")).toBe("Sent a 61 second voice note.");
    expect(jobs).toEqual([{ text: "Good morning. See the link for more.", speaker: "bf_emma", speed: 1.15 }]);
    const [note] = notes(app);
    expect(note).toMatchObject({
      text: "Good morning. See the link for more.",
      voiceNote: { path: `voice-notes/${note!.id}.m4a`, ms: 61_400, wave: WAVE },
    });
    expect(readdirSync(join(botFolder(home, "inbox"), "voice-notes"))).toEqual([`${note!.id}.m4a`]);
  });
});

test("a note that can't be made posts nothing and tells the bot to write instead", async () => {
  await withBot(
    async (_job, m4a) => {
      writeFileSync(m4a, "half");
      throw new Error("no model");
    },
    async (send, app, home) => {
      expect(await send("Good morning.")).toContain("(no model). Send it as a message instead.");
      expect(notes(app)).toEqual([]);
      expect(readdirSync(join(botFolder(home, "inbox"), "voice-notes"))).toEqual([]);
    },
  );
});

test("words that aren't English are turned away before any sound is made", async () => {
  await withBot(
    async () => {
      throw new Error("must not speak");
    },
    async (send, app, home) => {
      expect(await send("శుభోదయం, ఈ రోజు మీకు రెండు పనులు ఉన్నాయి")).toContain("only work in English");
      expect(notes(app)).toEqual([]);
      expect(existsSync(join(botFolder(home, "inbox"), "voice-notes"))).toBe(false);
    },
  );
});
