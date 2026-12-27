import { expect, test } from "bun:test";
import type { Receipt } from "@chitti/core/protocol";
import { UploadFailed } from "@chitti/core/upload.logic";
import { type Attaching, draftFor } from "./drafts";

const rejected = { commandId: "req", ok: false, error: "The message was removed." } as const;
const accepted = { commandId: "req", ok: true } as const;
const file = { path: "files/map.png", name: "Map", preview: null, source: "Maps" };

type Sent = { name: string; onSent: (part: number) => void; done: () => void; fail: () => void; stopped: boolean };
function mac() {
  const sending: Sent[] = [];
  const pick = (name: string): Attaching => ({
    name,
    preview: null,
    size: 3,
    send: (onSent, signal) =>
      new Promise((resolve, reject) => {
        const sent: Sent = {
          name,
          onSent,
          done: () => resolve(`files/${name}`),
          fail: () => reject(new Error(`Couldn't attach ${name}. Try again.`)),
          stopped: false,
        };
        signal.addEventListener("abort", () => {
          sent.stopped = true;
          reject(signal.reason);
        });
        sending.push(sent);
      }),
  });
  return { sending, pick };
}
const settled = () => Bun.sleep(0);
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
  const { sending, pick } = mac();
  draft.edit({ text: "First" });
  draft.attach([pick("map.png")]);
  draft.edit({ text: "Updated" });
  let count = 0;
  await draft.send(async () => {
    count++;
    return accepted;
  });
  expect(count).toBe(0);
  sending[0]!.done();
  await settled();
  expect(draft.read().current).toMatchObject({ text: "Updated", files: [{ path: "files/map.png", name: "map.png" }] });
  draft.remove(draft.read().current.files[0]!);
  expect(draft.read().current.files).toHaveLength(0);
  draft.attach([pick("trip.mp4")]);
  sending[1]!.fail();
  await settled();
  expect(draft.read().notice).toBe("");
  expect(draft.read().uploads.map(({ failed }) => failed)).toEqual(["Didn't attach"]);
});

test("files added during an upload wait their turn and keep their order", async () => {
  const draft = draftFor({ id: "order", createdAt: 1 });
  const { sending, pick } = mac();
  draft.attach([pick("a.png")]);
  draft.attach([pick("b.png")]);
  sending[0]!.onSent(0.427);
  expect(draft.read().uploads.map(({ name, part }) => [name, part])).toEqual([
    ["a.png", 0.427],
    ["b.png", 0],
  ]);
  expect(sending).toHaveLength(1);
  sending[0]!.done();
  await settled();
  sending[1]!.done();
  await settled();
  expect(draft.read().current.files.map(({ path }) => path)).toEqual(["files/a.png", "files/b.png"]);
  expect(draft.read().uploads).toEqual([]);
});

test("one failed file doesn't stop the others, and goes again when he asks", async () => {
  const draft = draftFor({ id: "retry", createdAt: 1 });
  const { sending, pick } = mac();
  draft.attach([pick("a.png"), pick("b.png")]);
  sending[0]!.fail();
  await settled();
  sending[1]!.done();
  await settled();
  expect(draft.read().current.files.map(({ name }) => name)).toEqual(["b.png"]);
  let sends = 0;
  draft.sendWhenAttached(() => sends++);
  expect(draft.read().notice).toBe("Try a.png again or remove it, then send.");
  draft.retry(draft.read().uploads[0]!);
  sending[2]!.done();
  await settled();
  expect(draft.read()).toMatchObject({
    uploads: [],
    notice: "",
    current: { files: [{ name: "b.png" }, { name: "a.png" }] },
  });
  expect(sends).toBe(0);
});

test("a file that fails says why, and a waiting Send tells him what to fix", async () => {
  const draft = draftFor({ id: "reason", createdAt: 1 });
  const { sending, pick } = mac();
  let sends = 0;
  draft.attach([
    {
      ...pick("backup.zip"),
      send: () => Promise.reject(new UploadFailed("backup.zip", "The Mac only has room for 500 MB more.")),
    },
    pick("a.png"),
  ]);
  await settled();
  expect(draft.read()).toMatchObject({
    notice: "",
    uploads: [{ failed: "The Mac only has room for 500 MB more." }, { failed: null }],
  });
  draft.cancel(draft.read().uploads[0]!);
  draft.sendWhenAttached(() => sends++);
  sending[0]!.fail();
  await settled();
  expect(draft.read()).toMatchObject({ queued: null, notice: "Try a.png again or remove it, then send." });
  expect(sends).toBe(0);
});

test("removing a file during its upload stops it and starts the next", async () => {
  const draft = draftFor({ id: "cancel", createdAt: 1 });
  const { sending, pick } = mac();
  draft.attach([pick("movie.mp4"), pick("note.txt")]);
  draft.cancel(draft.read().uploads[0]!);
  await settled();
  expect(sending[0]!.stopped).toBe(true);
  expect(sending[1]!.name).toBe("note.txt");
  sending[1]!.done();
  await settled();
  expect(draft.read()).toMatchObject({ uploads: [], notice: "", current: { files: [{ name: "note.txt" }] } });
});

test("Send during an upload goes once when every file is attached, unless he changes the message", async () => {
  const draft = draftFor({ id: "queued", createdAt: 1 });
  const { sending, pick } = mac();
  let sends = 0;
  draft.edit({ text: "Look at these" });
  draft.attach([pick("a.png"), pick("b.png")]);
  draft.sendWhenAttached(() => sends++);
  sending[0]!.done();
  await settled();
  expect(sends).toBe(0);
  sending[1]!.done();
  await settled();
  expect(sends).toBe(1);
  draft.attach([pick("c.png")]);
  draft.sendWhenAttached(() => sends++);
  draft.edit({ text: "Look at these, wait" });
  sending[2]!.done();
  await settled();
  expect(sends).toBe(1);
  expect(draft.read().queued).toBeNull();
});

test("a message takes 10 files and names what was left out", () => {
  const draft = draftFor({ id: "many", createdAt: 1 });
  const { pick } = mac();
  draft.attach(Array.from({ length: 9 }, (_, i) => pick(`${i}.png`)));
  draft.attach([pick("ten.png"), pick("eleven.png")]);
  expect(draft.read().uploads).toHaveLength(10);
  expect(draft.read().notice).toBe("A message can have up to 10 files. eleven.png was left out.");
  draft.clear();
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
  draft.edit({ text: "next" });
  second.resolve(rejected);
  await b;
  expect(draft.read()).toMatchObject({
    saved: [{ text: "second", reply, files: [file] }],
    current: { text: "next" },
    notice: rejected.error,
  });
  first.resolve(accepted);
  await a;
  expect(draft.read()).toMatchObject({ current: { text: "next" }, notice: rejected.error });
});

test("uncertain delivery preserves quote and pending file for human review", async () => {
  const draft = draftFor({ id: "uncertain", createdAt: 1 });
  draft.edit({ text: "letter", reply, files: [file] });
  await draft.send(async () => {
    throw Error("offline");
  });
  expect(draft.read()).toMatchObject({
    current: { text: "letter", reply, files: [file] },
    notice: "Delivery is uncertain. Check the chat before trying again.",
  });
});
