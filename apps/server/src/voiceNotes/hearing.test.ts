import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { forModel } from "../chat/chat.logic.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { Hear } from "./hearing.ts";

const WAVE = [0.2, 1, 0.4];
const heard =
  (words: string): Hear =>
  async () => ({ ms: 4200, wave: WAVE, words });

async function withBot(hear: Hear, run: (app: ReturnType<typeof createChitti>) => Promise<void>) {
  const home = mkdtempSync(join(tmpdir(), "chitti-hearing-"));
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude: new FakeHarness("claude"), codex: new FakeHarness("codex") },
    hearVoiceMessage: hear,
  });
  try {
    app.dispatch("new", { type: "bot.create", id: "inbox", job: "", apps: [] });
    await run(app);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
}

const saved = async (app: ReturnType<typeof createChitti>, name = "voice.m4a") =>
  (await app.saveFile("inbox", name, new TextEncoder().encode(name).buffer))!.path;

test("a voice message reaches the bot as its words, with where the recording is", async () => {
  await withBot(heard("Leave Mobbin until Friday."), async (app) => {
    const path = await saved(app);
    const voice = await app.hearVoice("inbox", path);
    expect(voice).toEqual({ path, ms: 4200, wave: WAVE, words: "Leave Mobbin until Friday." });
    const voiceNote = { path, ms: 4200, wave: WAVE };
    const text = "Leave Mobbin until Friday.";
    const sent = app.dispatch("say", {
      type: "chat.send",
      botId: "inbox",
      text,
      attachments: [{ path }],
      voiceNote,
    });
    expect(sent.ok).toBe(true);
    const bot = app.log.state().bots.inbox!;
    const item = bot.items.find((i) => i.kind === "user")!;
    expect(item).toMatchObject({ text, attachments: [{ path }], voiceNote });
    const said = forModel(bot, text, item.id);
    expect(said).toContain(text);
    expect(said).toContain(`The recording is ${path} in your folder.`);
    expect(said).not.toContain("attached");
  });
});

test("a voice message whose words couldn't be written out still goes", async () => {
  await withBot(heard(""), async (app) => {
    const path = await saved(app);
    const sent = app.dispatch("say", {
      type: "chat.send",
      botId: "inbox",
      text: "",
      attachments: [{ path }],
      voiceNote: { path, ms: 4200, wave: WAVE },
    });
    expect(sent.ok).toBe(true);
    const bot = app.log.state().bots.inbox!;
    const item = bot.items.find((i) => i.kind === "user")!;
    expect(forModel(bot, "", item.id)).toContain("words couldn't be written out");
  });
});

test("only a sound file in the bot's folder is listened to", async () => {
  let listened = 0;
  const hear: Hear = async () => {
    listened++;
    return { ms: 1, wave: WAVE, words: "" };
  };
  await withBot(hear, async (app) => {
    const notes = await saved(app, "notes.txt");
    for (const path of ["../events.sqlite", "files/gone.m4a", notes])
      expect(await app.hearVoice("inbox", path)).toHaveProperty("error");
    expect(await app.hearVoice("nobody", "voice.m4a")).toBeNull();
    expect(listened).toBe(0);
  });
});

test("a recording that isn't attached to its voice message is refused", async () => {
  await withBot(heard("Hi"), async (app) => {
    const voiceNote = { path: "files/voice.m4a", ms: 1, wave: WAVE };
    expect(app.dispatch("say", { type: "chat.send", botId: "inbox", text: "Hi", voiceNote })).toMatchObject({
      ok: false,
    });
  });
});

test("a bot hears that a phone's full-quality recording follows its small copy", async () => {
  await withBot(heard("Hi"), async (app) => {
    const path = await saved(app);
    const send = (id: string, original: string) =>
      app.dispatch(id, {
        type: "chat.send",
        botId: "inbox",
        text: "Hi",
        attachments: [{ path }],
        voiceNote: { path, ms: 1, wave: WAVE, original },
      });
    expect(send("outside", "../voice.wav")).toMatchObject({ ok: false });
    expect(send("say", "files/voice.wav")).toMatchObject({ ok: true });
    const bot = app.log.state().bots.inbox!;
    const item = bot.items.find((i) => i.kind === "user")!;
    expect(forModel(bot, "Hi", item.id)).toContain(
      `The recording is ${path} in your folder. That is a small copy. The full-quality recording is on its way to files/voice.wav and can land a few minutes later.`,
    );
  });
});
