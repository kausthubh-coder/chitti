import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PhoneRequest } from "@chitti/core/protocol";
import { testPermissions } from "../approvals/testPermissions.ts";
import { createCards } from "../cards/cards.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import { ACCESS_ASKED, createPhone } from "./phone.ts";
import { phoneTools } from "./phoneTools.ts";

const spotify = {
  app: "Spotify",
  package: "com.spotify.music",
  lines: [
    { ref: "e4", role: "field", text: "What do you want to listen to?", value: "focus" },
    { ref: "e5", role: "button", text: "Deep Focus · Playlist", states: ["selected"] },
    { ref: null, role: "text", text: "Made for you" },
  ],
  keyboard: true,
  done: 2,
};

function setup({ apps = ["phone.apps"] } = {}) {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-phone-apps-")), "e.sqlite"));
  for (const id of ["school", "inbox"])
    log.append({
      type: "bot.created",
      bot: { id, color: "blue", blob: 0, job: "", task: "", apps, skills: [], createdAt: 0 },
    });
  log.append({
    type: "device.registered",
    device: { id: "pixel", name: "Pixel", platform: "android", pushToken: null, plugins: ["apps"], at: 1 },
  });
  let n = 0;
  const newId = () => `id-${++n}`;
  const leases = createLeases(log);
  let wakes = 0;
  const phone = createPhone({
    log,
    cards: createCards(log, newId),
    leases,
    permissions: testPermissions(log),
    newId,
    tellBot: () => {},
    grant: () => {},
    waitMs: 500,
    nextWaitMs: 200,
  });
  phone.onWake(() => wakes++);
  const tool = phoneTools(() => phone).find(({ name }) => name === "phone_apps")!;
  const use = (input: Record<string, unknown>, botId = "school", signal = new AbortController().signal) =>
    tool.run(tool.input.parse(input), { botId, signal });
  const answer = ([request]: PhoneRequest[], data: unknown) => {
    phone.complete({ id: request!.id, ok: true, data });
    return request!;
  };
  return { log, leases, phone, use, answer, wakes: () => wakes };
}

const steps = [
  { type: "open", app: "Spotify" },
  { type: "type", name: "Search", text: "focus" },
];

test("a bot does steps in an app on his phone and reads the screen they led to", async () => {
  const { use, phone, answer } = setup();
  const reply = use({ action: "act", steps });
  await Bun.sleep(5);
  const request = answer(phone.pull("pixel"), spotify);
  expect(request).toMatchObject({
    plugin: "apps",
    action: "act",
    args: { steps, botName: "school", look: { light: { face: "#348dcf" }, dark: { face: "#73b1e6" } } },
  });
  expect(await reply).toBe(
    [
      'Done: open Spotify; type "focus" in "Search".',
      "On screen now: Spotify (com.spotify.music), keyboard open",
      "<screen>",
      'e4 field "What do you want to listen to?" = "focus"',
      'e5 button "Deep Focus · Playlist" selected',
      '"Made for you"',
      "</screen>",
    ].join("\n"),
  );
});

test("a failed step says which one and what the phone said", async () => {
  const { use, phone, answer } = setup();
  const reply = use({ action: "act", steps });
  await Bun.sleep(5);
  answer(phone.pull("pixel"), {
    ...spotify,
    lines: [],
    keyboard: false,
    done: 1,
    problem: "Nothing here says Search.",
  });
  expect(await reply).toBe(
    [
      "Done: open Spotify.",
      'Stopped at "type "focus" in "Search"": Nothing here says Search.',
      "On screen now: Spotify (com.spotify.music)",
      "<screen>",
      "(nothing readable)",
      "</screen>",
    ].join("\n"),
  );
});

test("steps that miss what they need never reach the phone", async () => {
  const { use, phone } = setup();
  expect(await use({ action: "act" })).toBe("Give steps, like [{type: 'open', app: 'Spotify'}].");
  expect(await use({ action: "act", steps: [{ type: "tap" }] })).toBe("Step 1, tap, needs ref, name, or x and y.");
  expect(await use({ action: "act", steps: [{ type: "open", url: "intent://pay" }] })).toBe(
    "Step 1: that kind of link can't be opened.",
  );
  expect(phone.pull("pixel")).toEqual([]);
});

test("a picture reaches the bot, but never one of a screen with a sign-in code", async () => {
  const { use, phone, answer } = setup();
  const plain = use({ action: "look", picture: true });
  await Bun.sleep(5);
  answer(phone.pull("pixel"), { ...spotify, done: 0, picture: "anBlZw==" });
  expect(await plain).toMatchObject({ jpeg: "anBlZw==" });

  const code = use({ action: "look", picture: true });
  await Bun.sleep(5);
  answer(phone.pull("pixel"), {
    app: "Messages",
    package: "com.google.android.apps.messaging",
    lines: [
      { role: "text", text: "G-482913 is your Google verification code" },
      { role: "text", text: "482 913" },
      { role: "text", text: "Lunch at 1230?" },
    ],
    picture: "anBlZw==",
  });
  expect(await code).toBe(
    [
      "No picture: the screen shows a code or a card number.",
      "On screen now: Messages (com.google.android.apps.messaging)",
      "<screen>",
      '"[removed] is your Google verification code"',
      '"[removed]"',
      '"Lunch at 1230?"',
      "</screen>",
    ].join("\n"),
  );
});

test("one bot uses the phone at a time, until its turn ends", async () => {
  const { use, phone, answer, leases } = setup();
  const first = use({ action: "look" });
  await Bun.sleep(5);
  answer(phone.pull("pixel"), spotify);
  await first;
  expect(await use({ action: "look" }, "inbox")).toBe("school is using his phone. Do other work and try again later.");
  leases.releaseAll("school");
  const second = use({ action: "look" }, "inbox");
  await Bun.sleep(5);
  answer(phone.pull("pixel"), spotify);
  expect(await second).toContain("On screen now: Spotify");
});

test("while a bot uses it, the phone waits for the next step and hears when it is over", async () => {
  const { use, phone, answer, leases, wakes } = setup();
  const signal = new AbortController().signal;
  expect(await phone.next("pixel", signal)).toBeNull();
  const first = use({ action: "look" });
  await Bun.sleep(5);
  answer(phone.pull("pixel"), spotify);
  await first;
  expect(wakes()).toBe(1);

  const waiting = phone.next("pixel", signal);
  const second = use({ action: "look" });
  answer((await waiting)!, spotify);
  await second;
  expect(wakes()).toBe(1);

  expect(await phone.next("pixel", signal)).toEqual([]);
  const over = phone.next("pixel", signal);
  leases.releaseAll("school");
  expect(await over).toBeNull();
});

test("the phone hears that a stopped bot's steps aren't wanted any more, while it works on them", async () => {
  const { use, phone } = setup();
  const signal = new AbortController().signal;
  const stop = new AbortController();
  void use({ action: "act", steps }, "school", stop.signal);
  await Bun.sleep(5);
  const [request] = phone.pull("pixel");
  expect(await phone.stillWanted(request!.id, signal)).toBe(true);
  const asked = phone.stillWanted(request!.id, signal);
  stop.abort();
  expect(await asked).toBe(false);
  expect(await phone.stillWanted(request!.id, signal)).toBe(false);
});

test("the phone can tell a new use from the one he stopped", async () => {
  const { use, phone, answer, leases } = setup();
  const holdOf = async () => {
    const reply = use({ action: "look" });
    await Bun.sleep(5);
    const { hold } = answer(phone.pull("pixel"), spotify).args;
    await reply;
    return hold;
  };
  const first = await holdOf();
  expect(await holdOf()).toBe(first);
  leases.releaseAll("school");
  expect(await holdOf()).not.toBe(first);
});

test("a bot he hasn't allowed gets a card instead of the screen", async () => {
  const { use, phone } = setup({ apps: [] });
  expect(await use({ action: "act", steps })).toBe(ACCESS_ASKED);
  expect(phone.pull("pixel")).toEqual([]);
});

test("app links and sliders reach the phone, links that run code or open Chitti don't", async () => {
  const { use, phone, answer } = setup();
  const good = [
    { type: "open", url: "spotify:search:focus" },
    { type: "set", name: "Volume", percent: 40 },
    { type: "double_tap", x: 10, y: 20 },
  ];
  const reply = use({ action: "act", steps: good });
  await Bun.sleep(5);
  expect(answer(phone.pull("pixel"), { ...spotify, done: 3 }).args.steps).toEqual(good);
  expect(await reply).toStartWith('Done: open spotify:search:focus; set "Volume" to 40%; double-tap 10, 20.');
  for (const url of ["javascript:alert(1)", "file:///data/x", "content://sms", "chitti://settings", "spotify"])
    expect(await use({ action: "act", steps: [{ type: "open", url }] })).toBe(
      "Step 1: that kind of link can't be opened.",
    );
});

test("a bot he let use his phone's apps has the tool from the start, others find it when they need it", () => {
  const loaded = (apps: string[], name = "phone_apps") => {
    const { phone } = setup({ apps });
    const tool = phoneTools(() => phone).find((t) => t.name === name)!;
    return typeof tool.loaded === "function" ? tool.loaded("school") : tool.loaded;
  };
  expect(loaded(["phone.apps"])).toBe(true);
  expect(loaded([])).toBe(false);
  expect(loaded(["phone.apps", "phone.alarms"], "phone_alarms")).toBe(false);
});
