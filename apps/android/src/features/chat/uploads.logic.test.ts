import { expect, test } from "bun:test";
import { createUploads } from "./uploads.logic";

const errands = { id: "errands", createdAt: 1 };
const school = { id: "school", createdAt: 1 };

function phone() {
  const sending: { name: string; onSent: (part: number) => void; done: (path: string) => void; fail: () => void }[] =
    [];
  const attached: string[] = [];
  const service: string[] = [];
  const uploads = createUploads({
    send: (_, name, __, onSent) =>
      new Promise((done, reject) => sending.push({ name, onSent, done, fail: () => reject(new Error("network")) })),
    hear: async (_, path) => {
      if (path.includes("broken")) throw new Error("unreadable");
      return { path, ms: 1200, wave: [1], words: "Keep it short." };
    },
    attached: (bot, paths) => void attached.push(...paths.map((path) => `${bot.id}:${path}`)),
    keepAwake: (_, note) => void service.push(note),
    rest: () => void service.push("rest"),
  });
  return { uploads, sending, attached, service };
}
const file = (name: string) => ({ name, uri: `file:///${name}` });

test("a chat opened again during an upload still shows it and still holds Send", async () => {
  const { uploads, sending, attached } = phone();
  const attaching = uploads.attach(errands, [file("trip.mp4")]);
  sending[0]!.onSent(0.427);
  expect(uploads.read("errands")).toEqual({ note: "Attaching trip.mp4… 42%", busy: true });
  expect(uploads.read("school")).toEqual({ note: null, busy: false });
  sending[0]!.onSent(1);
  expect(uploads.read("errands")).toEqual({ note: "Saving trip.mp4 on the Mac…", busy: true });
  sending[0]!.done("files/trip.mp4");
  await attaching;
  expect(uploads.read("errands")).toEqual({ note: null, busy: false });
  expect(attached).toEqual(["errands:files/trip.mp4"]);
});

test("Android keeps the app going until the last chat's upload ends", async () => {
  const { uploads, sending, service } = phone();
  const first = uploads.attach(errands, [file("a.zip")]);
  const second = uploads.attach(school, [file("b.zip")]);
  sending[0]!.done("files/a.zip");
  await first;
  expect(service).toEqual(["Attaching a.zip…", "Attaching b.zip…"]);
  sending[1]!.done("files/b.zip");
  await second;
  expect(service).toEqual(["Attaching a.zip…", "Attaching b.zip…", "rest"]);
});

test("a file that fails says so, keeps the ones before it and stops there", async () => {
  const { uploads, sending, attached, service } = phone();
  const attaching = uploads.attach(errands, [file("a.zip"), file("b.zip"), file("c.zip")]);
  sending[0]!.done("files/a.zip");
  await Bun.sleep(0);
  sending[1]!.fail();
  await attaching;
  expect(uploads.read("errands")).toEqual({ note: "Couldn't attach b.zip. Try again.", busy: false });
  expect(attached).toEqual(["errands:files/a.zip"]);
  expect(sending.map(({ name }) => name)).toEqual(["a.zip", "b.zip"]);
  expect(service.at(-1)).toBe("rest");
  uploads.forgetNote("errands");
  expect(uploads.read("errands")).toEqual({ note: null, busy: false });
});

test("a voice message uploads, gets its words, and isn't left in the box", async () => {
  const { uploads, sending, attached } = phone();
  const saying = uploads.voice("errands", file("voice.m4a"));
  sending[0]!.onSent(0.5);
  expect(uploads.read("errands")).toEqual({ note: "Sending… 50%", busy: true });
  sending[0]!.done("files/voice.m4a");
  expect(await saying).toEqual({ path: "files/voice.m4a", ms: 1200, wave: [1], words: "Keep it short." });
  expect(uploads.read("errands")).toEqual({ note: null, busy: false });
  expect(attached).toEqual([]);
});

test("a voice message that can't go says so and can be tried again", async () => {
  const { uploads, sending } = phone();
  const saying = uploads.voice("errands", file("voice.m4a"));
  sending[0]!.done("files/broken.m4a");
  expect(await saying).toBeNull();
  expect(uploads.read("errands")).toEqual({ note: "The voice message didn't send. Try again.", busy: false });
});
