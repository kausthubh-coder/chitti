import { expect, test } from "bun:test";
import type { Receipt } from "@chitti/core/protocol";
import { createOutbox } from "./outbox.logic";

function phone() {
  let saved: string | null = null;
  let ids = 0;
  const state = { online: false, mac: "home", refuse: "" };
  const sent: { id: string; text: string }[] = [];
  const open = () =>
    createOutbox({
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
