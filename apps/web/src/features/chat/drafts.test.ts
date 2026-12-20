import { expect, test } from "bun:test";
import type { Receipt } from "@chitti/core/protocol";
import { draftFor } from "./drafts";

const rejected = { commandId: "req", ok: false, error: "The message was removed." } as const;
const accepted = { commandId: "req", ok: true } as const;
const file = { path: "files/map.png", name: "Map", preview: null, source: "Maps" };
const reply = { quote: { id: "m1", text: "Station", from: "school" }, selection: true };

test("when the Mac rejects a send, the original text, quoted selection and attachment return together", async () => {
  const draft = draftFor({ id: "inbox", createdAt: 1 });
  draft.edit({ text: " When is that? ", reply, files: [file] });
  let count = 0;
  const response = Promise.withResolvers<Receipt>();
  const pending = draft.send(() => {
    count++;
    return response.promise;
  });
  await draft.send(async () => {
    count++;
    return accepted;
  });
  expect(count).toBe(1);
  expect(draft.read().current.text).toBe("");
  response.resolve(rejected);
  await pending;
  expect(draft.read().current).toEqual({ text: " When is that? ", reply, files: [file] });
  expect(draft.read().notice).toBe(rejected.error);
  await draft.send(async () => accepted);
  expect(draft.read().current).toEqual({ text: "", reply: null, files: [] });
  expect(draft.read().saved).toHaveLength(0);
});

test("a late failure never overwrites a newer draft, including in another chat", async () => {
  const bot = { id: "school", createdAt: 1 };
  const draft = draftFor(bot);
  draft.edit({ text: "First", reply, files: [file] });
  const response = Promise.withResolvers<Receipt>();
  const pending = draft.send(() => response.promise);
  draft.edit({ text: "Second" });
  const other = draftFor({ id: "another", createdAt: 1 });
  other.edit({ text: "Unrelated" });
  response.resolve(rejected);
  await pending;
  expect(other.read().current.text).toBe("Unrelated");
  expect(draftFor(bot).read().current.text).toBe("Second");
  expect(draft.read().saved[0]).toEqual({ text: "First", reply, files: [file] });
  draft.review();
  expect(draft.read().current.text).toBe("First");
  expect(draft.read().saved[0]?.text).toBe("Second");
  draft.review();
  draft.discard();
  expect(draft.read().current.text).toBe("Second");
  expect(draft.read().saved).toHaveLength(0);
  expect(draftFor({ ...bot, createdAt: 2 }).read().current.text).toBe("");
});

test("no partial send while a pick uploads, and its completion keeps new text", async () => {
  const draft = draftFor({ id: "desk", createdAt: 1 });
  draft.edit({ text: "First" });
  const response = Promise.withResolvers<(typeof file)[]>();
  const pending = draft.upload("Uploading", () => response.promise);
  draft.edit({ text: "Updated" });
  let count = 0;
  await draft.send(async () => {
    count++;
    return accepted;
  });
  expect(count).toBe(0);
  response.resolve([file]);
  await pending;
  expect(draft.read().current).toMatchObject({ text: "Updated", files: [file] });
  draft.remove(file);
  expect(draft.read().current.files).toHaveLength(0);
  await draft.upload("Uploading", async () => {
    throw Error("Upload failed");
  });
  expect(draft.read().notice).toBe("Upload failed");
  expect(draft.read().uploading).toBe(false);
});

test("two replies rejected out of order can both be recovered without a duplicate send", async () => {
  const draft = draftFor({ id: "errors", createdAt: 1 });
  const response = Promise.withResolvers<Receipt>();
  draft.edit({ text: "First" });
  const a = draft.send(() => response.promise);
  draft.edit({ text: "Second" });
  await draft.send(async () => rejected);
  response.resolve(rejected);
  await a;
  expect(draft.read().current.text).toBe("Second");
  expect(draft.read().saved.map((d) => d.text)).toEqual(["First"]);
  draft.review();
  expect(draft.read().current.text).toBe("First");
  expect(draft.read().saved[0]?.text).toBe("Second");
});

test("two sends keep independent receipts and a late one cannot clear new work", async () => {
  const draft = draftFor({ id: "delayed", createdAt: 1 });
  const first = Promise.withResolvers<Receipt>();
  const second = Promise.withResolvers<Receipt>();
  draft.edit({ text: "first" });
  const a = draft.send(() => first.promise);
  draft.edit({ text: "second", reply, files: [file] });
  const b = draft.send(() => second.promise);
  expect(draft.read().sending).toBe(2);
  draft.edit({ text: "next" });
  second.resolve(rejected);
  await b;
  expect(draft.read()).toMatchObject({
    sending: 1,
    saved: [{ text: "second", reply, files: [file] }],
    current: { text: "next" },
    notice: rejected.error,
  });
  first.resolve(accepted);
  await a;
  expect(draft.read()).toMatchObject({ sending: 0, waiting: 0, current: { text: "next" }, notice: rejected.error });
});

test("uncertain delivery preserves quote and pending file for human review", async () => {
  const draft = draftFor({ id: "uncertain", createdAt: 1 });
  draft.edit({ text: "letter", reply, files: [file] });
  await draft.send(async () => {
    throw Error("offline");
  });
  expect(draft.read()).toMatchObject({
    sending: 0,
    waiting: 0,
    current: { text: "letter", reply, files: [file] },
    notice: "Delivery is uncertain. Check the chat before trying again.",
  });
});
