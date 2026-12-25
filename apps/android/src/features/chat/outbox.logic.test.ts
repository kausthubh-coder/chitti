import { expect, test } from "bun:test";
import type { Receipt } from "@chitti/core/protocol";
import { createOutbox } from "./outbox.logic";

const noVoice = {
  online: () => true,
  smallCopy: () => Promise.reject(new Error("no voice here")),
  upload: () => Promise.reject(new Error("no voice here")),
  hear: () => Promise.reject(new Error("no voice here")),
  sendOriginal: () => {},
  keepAwake: () => {},
  rest: () => {},
};

function phone() {
  let saved: string | null = null;
  let ids = 0;
  const state = { online: false, mac: "home", refuse: "" };
  const sent: { id: string; text: string }[] = [];
  const open = () =>
    createOutbox({
      ...noVoice,
      saved,
      save: (rows) => {
        saved = rows;
      },
      newId: () => `m${++ids}`,
      mac: () => state.mac,
      send: async (id, { text }): Promise<Receipt | null> => {
        if (!state.online) return null;
        sent.push({ id, text });
        return state.refuse ? { commandId: id, ok: false, error: state.refuse } : { commandId: id, ok: true };
      },
    });
  return { state, sent, open };
}
const message = (text: string) => ({ botId: "errands", text, paths: [], replyTo: null });
const settle = () => Bun.sleep(0);

test("a message written offline survives closing the app and goes out once, under its first id", async () => {
  const { state, sent, open } = phone();
  const before = open();
  before.send(message("Move it to Thursday"));
  before.send(message("Never mind"));
  before.remove("m2");
  await settle();
  const after = open();
  expect(after.rows()).toEqual([{ id: "m1", mac: "home", ...message("Move it to Thursday"), status: "sending" }]);
  state.online = true;
  after.retry();
  await settle();
  expect(sent).toEqual([{ id: "m1", text: "Move it to Thursday" }]);
  expect(after.rows()).toEqual([]);
  open().retry();
  await settle();
  expect(sent).toHaveLength(1);
});

test("a refused message says why, waits for Resend, and then goes out under a new id", async () => {
  const { state, sent, open } = phone();
  Object.assign(state, { online: true, refuse: "That bot is gone." });
  open().send(message("Book it"));
  await settle();
  const outbox = open();
  expect(outbox.rows()).toMatchObject([{ id: "m1", status: "rejected", error: "That bot is gone." }]);
  outbox.retry();
  await settle();
  expect(sent).toHaveLength(1);
  state.refuse = "";
  outbox.resend("m1");
  await settle();
  expect(sent).toEqual([
    { id: "m1", text: "Book it" },
    { id: "m2", text: "Book it" },
  ]);
  expect(outbox.rows()).toEqual([]);
});

test("a message written for one Mac waits for that Mac and never goes to another", async () => {
  const { state, sent, open } = phone();
  const outbox = open();
  outbox.send(message("For home"));
  Object.assign(state, { online: true, mac: "http://laptop:4870" });
  outbox.retry();
  await settle();
  expect(sent).toEqual([]);
  state.mac = "home";
  outbox.retry();
  await settle();
  expect(sent).toEqual([{ id: "m1", text: "For home" }]);
});

test("a message about a page's part keeps the part while it waits, and sends it", async () => {
  const sent: unknown[] = [];
  let saved: string | null = null;
  let online = false;
  const open = () =>
    createOutbox({
      ...noVoice,
      saved,
      save: (rows) => {
        saved = rows;
      },
      newId: () => "m1",
      mac: () => "home",
      send: async (id, command) => {
        if (!online) return null;
        sent.push(command);
        return { commandId: id, ok: true };
      },
    });
  const part = { pageId: "jobs", name: "Applications", text: "Bosch" };
  open().send({ ...message("Sort these by date"), part });
  await settle();
  online = true;
  open().retry();
  await settle();
  expect(sent).toEqual([{ type: "chat.send", botId: "errands", text: "Sort these by date", part }]);
});

function recorder() {
  let saved: string | null = null;
  let ids = 0;
  const state = { online: true };
  const uploads: { name: string; onSent: (part: number) => void; done: () => void; fail: () => void }[] = [];
  const sent: unknown[] = [];
  const originals: string[] = [];
  const service: string[] = [];
  const open = () =>
    createOutbox({
      saved,
      save: (rows) => {
        saved = rows;
      },
      newId: () => `v${++ids}`,
      mac: () => "home",
      async send(id, command) {
        if (!state.online) return null;
        sent.push(command);
        return { commandId: id, ok: true };
      },
      online: () => state.online,
      retryWaits: [0, 0],
      smallCopy: async ({ name, uri }) => ({ name: name.replace("wav", "m4a"), uri: uri.replace("wav", "m4a") }),
      upload: (_, { name }, onSent) =>
        new Promise((done, reject) =>
          uploads.push({ name, onSent, done: () => done(`files/${name}`), fail: () => reject(new Error("network")) }),
        ),
      hear: async (_, path) => ({ path, ms: 1200, wave: [0.1], words: "Keep it short." }),
      sendOriginal: (botId, { uri }) => void originals.push(`${botId}:${uri}`),
      keepAwake: (_, __, note) => void service.push(note),
      rest: () => void service.push("rest"),
    });
  return { state, uploads, sent, originals, service, open };
}
const uri = "file:///voice.wav";
const spoken = {
  ...message(""),
  paths: [uri],
  voiceNote: { path: uri, ms: 1250, wave: [1] },
  recording: { name: "voice.wav", uri },
};
const delivered = {
  type: "chat.send",
  botId: "errands",
  text: "Keep it short.",
  attachments: [{ path: "files/voice.m4a" }],
  voiceNote: { path: "files/voice.m4a", ms: 1200, wave: [1], original: "files/voice.wav" },
};

test("a voice message is in the chat at once, says how far it is, and goes with its words", async () => {
  const { uploads, sent, originals, service, open } = recorder();
  const outbox = open();
  outbox.send(spoken);
  expect(outbox.rows()).toMatchObject([{ id: "v1", status: "sending", voiceNote: { path: uri, wave: [1] } }]);
  expect(outbox.note("v1")).toBe("Sending…");
  await settle();
  uploads[0]!.onSent(0.5);
  expect(outbox.note("v1")).toBe("Sending… 50%");
  uploads[0]!.onSent(1);
  expect(outbox.note("v1")).toBe("Writing out the words…");
  expect(originals).toEqual([]);
  uploads[0]!.done();
  await settle();
  expect(uploads.map(({ name }) => name)).toEqual(["voice.m4a"]);
  expect(sent).toEqual([delivered]);
  expect(originals).toEqual([`errands:${uri}`]);
  expect(outbox.rows()).toEqual([]);
  expect(outbox.note("v1")).toBeNull();
  expect(service).toEqual(["Sending…", "Sending… 50%", "Writing out the words…", "rest"]);
});

test("a text sent during a voice upload doesn't wait for it", async () => {
  const { sent, open } = recorder();
  const outbox = open();
  outbox.send(spoken);
  outbox.send(message("And book it"));
  await settle();
  expect(sent).toEqual([{ type: "chat.send", botId: "errands", text: "And book it" }]);
  expect(outbox.rows().map(({ id }) => id)).toEqual(["v1"]);
});

test("a voice message that loses the connection goes by itself later, also after closing the app", async () => {
  const { state, uploads, sent, open } = recorder();
  const before = open();
  before.send(spoken);
  await settle();
  state.online = false;
  uploads[0]!.fail();
  await settle();
  expect(before.rows()).toMatchObject([{ status: "sending" }]);
  const after = open();
  state.online = true;
  after.retry();
  after.retry();
  await settle();
  expect(uploads).toHaveLength(2);
  uploads[1]!.done();
  await settle();
  expect(sent).toEqual([delivered]);
});

const fails = async (upload: { fail: () => void }) => {
  upload.fail();
  await Bun.sleep(5);
};

test("a voice message whose upload fails once is tried again without him", async () => {
  const { uploads, sent, open } = recorder();
  const outbox = open();
  outbox.send(spoken);
  await settle();
  await fails(uploads[0]!);
  expect(outbox.rows()).toMatchObject([{ status: "sending" }]);
  uploads[1]!.done();
  await settle();
  expect(sent).toEqual([delivered]);
});

test("a voice message that fails three times says so, and Resend sends the same recording", async () => {
  const { uploads, sent, open } = recorder();
  const outbox = open();
  outbox.send(spoken);
  await settle();
  for (const nth of [0, 1, 2]) await fails(uploads[nth]!);
  expect(outbox.rows()).toMatchObject([{ status: "rejected", error: "The recording didn't reach the Mac." }]);
  outbox.resend("v1");
  await settle();
  uploads[3]!.done();
  await settle();
  expect(sent).toEqual([delivered]);
});

test("a voice message deleted while it uploads is never sent", async () => {
  const { uploads, sent, originals, open } = recorder();
  const outbox = open();
  outbox.send(spoken);
  await settle();
  outbox.remove("v1");
  uploads[0]!.done();
  await settle();
  expect([sent, originals, outbox.rows()]).toEqual([[], [], []]);
});
