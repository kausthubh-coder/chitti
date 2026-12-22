import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@chitti/core/client";
import { type ChatItem, type EventBody, type SearchHit, SearchResults } from "@chitti/core/protocol";
import { ITEMS_KEPT } from "@chitti/core/state.logic";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";

const DAY = 86_400_000;
const start = Date.UTC(2026, 0, 5, 15);
const home = mkdtempSync(join(tmpdir(), "chitti-search-"));
const chitti = createChitti({
  home,
  harnesses: { claude: new FakeHarness("claude", 5, 0), codex: new FakeHarness("codex", 5, 0) },
  toolsBaseUrl: "http://127.0.0.1:1",
});
const server = startHttp({
  port: 0,
  host: "127.0.0.1",
  version: "test",
  webDist: join(home, "web"),
  chitti,
  whoIs: trustLocal,
});
const request = (path: string) => fetch(new URL(path, server.url));

async function search(query: string, botId?: string) {
  const asked = new URLSearchParams({ q: query, ...(botId ? { bot: botId } : {}) });
  return SearchResults.parse(await (await request(`/api/search?${asked}`)).json());
}
const placeOf = (hit: SearchHit) => (hit.kind === "file" ? hit.path : hit.itemId);
const places = async (query: string) => (await search(query)).map(({ botId, hits }) => [botId, ...hits.map(placeOf)]);
const top = async (query: string) => {
  const best = (await search(query))[0];
  return best ? `${best.botId} ${best.hits[0]!.kind} ${placeOf(best.hits[0]!)}` : null;
};
const shown = (hit: SearchHit) => hit.parts.map(({ text, hit }) => (hit ? `[${text}]` : text)).join("");

const bot = (id: string): EventBody => ({
  type: "bot.created",
  bot: { id, color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 1 },
});
const said = (botId: string, id: string, day: number, text: string, more: object = {}) => ({
  at: start + day * DAY,
  body: {
    type: "item.added",
    item: { kind: "bot", id, botId, at: start + day * DAY, text, harness: "claude", ...more } as ChatItem,
  } satisfies EventBody,
});
const wrote = (botId: string, id: string, day: number, text: string, more: object = {}) => ({
  at: start + day * DAY,
  body: {
    type: "item.added",
    item: { kind: "user", id, botId, at: start + day * DAY, text, ...more } as ChatItem,
  } satisfies EventBody,
});
const now = (body: EventBody, day: number) => ({ at: start + day * DAY, body });

beforeAll(async () => {
  chitti.log.append(bot("infra"), bot("errands"), bot("school"));
  chitti.log.importHistory([
    wrote("errands", "old-dentist", 0, "Book the dentist with Dr. Alvarez for a cleaning"),
    now({ type: "call.started", botId: "errands", callId: "early-call", from: "you", reason: null }, 1),
    now({ type: "call.said", botId: "errands", callId: "early-call", role: "you", text: "Are the curtains ready?" }, 1),
    now({ type: "call.ended", botId: "errands", callId: "early-call", status: "ended" }, 1),
    now(
      {
        type: "item.added",
        item: {
          kind: "card",
          id: "pay-domain",
          botId: "infra",
          at: start + DAY,
          answer: null,
          card: {
            type: "approval",
            action: "pay",
            title: "Pay $12.20 to renew kausthubh.dev?",
            rows: [["Registrar", "Cloudflare"]],
            confirm: "Pay $12.20",
            decline: "Not now",
          },
        },
      },
      1,
    ),
    now({ type: "card.answered", botId: "infra", itemId: "pay-domain", answer: { type: "decline" } }, 1),
    now({ type: "call.started", botId: "school", callId: "call-1", from: "you", reason: null }, 2),
    now({ type: "call.answered", botId: "school", callId: "call-1" }, 2),
    now({ type: "call.said", botId: "school", callId: "call-1", role: "you", text: "When is the biology lab?" }, 2),
    now({ type: "call.said", botId: "school", callId: "call-1", role: "bot", text: "Thursday in Snow Hall." }, 2),
    now({ type: "call.said", botId: "school", callId: "call-1", role: "you", text: "[removed]" }, 2),
    now({ type: "call.ended", botId: "school", callId: "call-1", status: "ended" }, 2),
    wrote("school", "call-echo", 2, "When is the biology lab?", { spoken: true }),
    ...Array.from({ length: ITEMS_KEPT + 100 }, (_, i) =>
      said("errands", `filler-${i}`, 3 + i / 100, `Checked parcel ${i} and them being late, theme park tickets too`),
    ),
    said("infra", "renewed", 10, "Your **domain** renewal went through: kausthubh.dev is paid until October."),
    said(
      "infra",
      "backup",
      11,
      "The nightly backup finished. The domain list is part of it, nothing else changed today.",
    ),
    said("school", "essay", 12, "The history essay is due Friday at 5 PM"),
    wrote("school", "cv", 13, "Send my CV to the lab coordinator"),
    said("school", "relay", 14, "I'll let the manager know."),
    said("errands", "same-new", 15, "Passport photos printed"),
    said("errands", "same-old", 14, "Passport photos printed"),
    said("school", "accents", 15, "Résumé review with José moved to Monday"),
  ]);
  mkdirSync(join(home, "bots", "school", "notes"), { recursive: true });
  writeFileSync(
    join(home, "bots", "school", "notes", "housing.md"),
    "# Lease\n\nThe landlord wants the deposit by June.",
  );
  writeFileSync(join(home, "bots", "school", ".env"), "LANDLORD_TOKEN=landlord");
  writeFileSync(join(home, "outside.md"), "landlord outside every bot folder");
  chitti.log.append({ type: "turn.ended", botId: "school", turnId: "none", status: "completed" });
  await chitti.search.filesRead();
});

afterAll(async () => {
  await server.stop(true);
  await chitti.close();
  rmSync(home, { recursive: true, force: true });
});

test.each([
  ["a typo", "dentsit", "errands message old-dentist"],
  ["two typos in a long word", "regstrar cloudlfare", "infra card pay-domain"],
  ["words in any order", "cleaning alvarez dentist", "errands message old-dentist"],
  ["another form of a word", "essays", "school message essay"],
  ["a synonym", "resume coordinator", "school message cv"],
  ["the start of the last word", "biology la", "school call call-1"],
  ["a card by its outcome", "declined renew", "infra card pay-domain"],
  ["a line said on a call", "snow hall", "school call call-1"],
  ["a file", "landlord deposit", "school file notes/housing.md"],
  ["a file by its name", "housing", "school file notes/housing.md"],
  [`a message more than ${ITEMS_KEPT} items back`, "book dentist", "errands message old-dentist"],
  ["a word without its accents", "jose review", "school message accents"],
  ["the most about the word, not the newest", "domain", "infra message renewed"],
  ["common words around a real one", "what about the essay", "school message essay"],
  ["only common words, as a phrase", "are the", "errands call early-call"],
])("search finds %s", async (_, query, expected) => {
  expect(await top(query)).toBe(expected);
});

test("common words, single letters and words that share no message find nothing", async () => {
  for (const query of ["the", "The ", "what is the", "a", "k", "", "  ", ".*", "essay dentist", "zebra"])
    expect(await search(query)).toEqual([]);
});

test("a finished word matches whole words only, and the last word counts as unfinished until a space", async () => {
  expect(await top("dent")).toBe("errands message old-dentist");
  expect(await search("dent ")).toEqual([]);
  expect(await search("dent alvarez")).toEqual([]);
});

test("an exact word comes before a mistyped one, and equal matches come newest first", async () => {
  chitti.log.importHistory([
    said("infra", "typo-word", 40, "The backpu disk arrived"),
    said("infra", "real-word", 20, "Order a second backup disk"),
  ]);
  expect((await places("backup disk"))[0]).toEqual(["infra", "real-word", "typo-word"]);
  expect(await places("passport photos")).toEqual([["errands", "same-new", "same-old"]]);
});

test("hits are grouped under their chat, the chat with the best hit first, with each matched word marked", async () => {
  const [first, ...rest] = await search("domain");
  expect(first!.botId).toBe("infra");
  expect(first!.hits.map(placeOf)).toEqual(["renewed", "backup"]);
  expect(rest).toEqual([]);
  expect(shown(first!.hits[0]!)).toBe("Your [domain] renewal went through: kausthubh.dev is paid until October.");
  const [card] = (await search("declined cloudflare"))[0]!.hits;
  expect(shown(card!)).toBe("[Declined] · Pay $12.20 to renew kausthubh.dev? · Registrar: [Cloudflare]");
});

test("spoken copies, removed call lines, passing remarks and files outside a bot's folder stay out", async () => {
  expect(await places("biology lab")).toEqual([["school", "call-1"]]);
  expect(await search("removed")).toEqual([]);
  expect(await search("manager know")).toEqual([]);
  expect(await places("landlord")).toEqual([["school", "notes/housing.md"]]);
});

test("search follows new messages, answers, files and deleted bots as they happen", async () => {
  chitti.log.append(bot("trips"));
  chitti.log.append({
    type: "item.added",
    item: {
      kind: "card",
      id: "hotel",
      botId: "trips",
      at: start,
      answer: null,
      card: {
        type: "question",
        prompt: "Which hotel in Lisbon?",
        options: [
          { key: "A", label: "Memmo Alfama" },
          { key: "B", label: "Santiago" },
        ],
      },
    } as ChatItem,
  });
  expect(await search("alfama")).toEqual([]);
  chitti.log.append({ type: "card.answered", botId: "trips", itemId: "hotel", answer: { type: "option", key: "A" } });
  expect(await top("alfama")).toBe("trips card hotel");

  const file = join(home, "bots", "trips", "packing.txt");
  mkdirSync(join(home, "bots", "trips"), { recursive: true });
  const turnOver = async () => {
    chitti.log.append({ type: "turn.ended", botId: "trips", turnId: "none", status: "completed" });
    await chitti.search.filesRead();
  };
  writeFileSync(file, "umbrella");
  await turnOver();
  expect(await top("umbrella")).toBe("trips file packing.txt");
  writeFileSync(file, "sunscreen lotion");
  await turnOver();
  expect(await search("umbrella")).toEqual([]);
  expect(await top("sunscreen")).toBe("trips file packing.txt");
  unlinkSync(file);
  await turnOver();
  expect(await search("sunscreen")).toEqual([]);

  chitti.log.append({ type: "bot.deleted", botId: "trips" });
  expect(await search("lisbon")).toEqual([]);
});

test("a bot's name in the question looks in its chat first, and one chat can be searched alone", async () => {
  chitti.log.append(
    said("infra", "passport-infra", 400, "Your passport scan is in the vault").body,
    said("errands", "passport-errands", 401, "The passport photo is booked").body,
  );
  const chats = async (query: string, botId?: string) => (await search(query, botId)).map((found) => found.botId);
  expect(await chats("passport")).toEqual(["errands", "infra"]);
  expect(await chats("what did infra say about the passport")).toEqual(["infra"]);
  expect(await chats("school passport")).toEqual([]);
  expect(await chats("passport", "infra")).toEqual(["infra"]);
  expect(await chats("passport", "school")).toEqual([]);
});

test("opening an old result brings it into the chat with what was around it, and it stays when new events arrive", async () => {
  const client = createClient({ url: `ws://${server.url.host}/ws`, socket: (url) => new WebSocket(url) as never });
  const items = () => client.getSnapshot().state.bots.errands?.items ?? [];
  const until = async (ready: () => boolean) => {
    const deadline = Date.now() + 5_000;
    while (!ready() && Date.now() < deadline) await Bun.sleep(10);
    expect(ready()).toBe(true);
  };
  client.onChat("errands");
  await until(() => items().length === ITEMS_KEPT);
  expect(items().some(({ id }) => id === "old-dentist")).toBe(false);
  await client.openAt("errands", "old-dentist", request);
  expect(
    items()
      .slice(0, 2)
      .map(({ id }) => id),
  ).toEqual(["old-dentist", "early-call"]);
  expect(items().filter(({ id }) => id === "early-call")).toHaveLength(1);
  expect(items()[41]).toMatchObject({ kind: "note", text: "Some messages in between aren't shown" });

  chitti.log.append({
    type: "item.added",
    item: { kind: "bot", id: "just-now", botId: "errands", at: Date.now(), text: "Done", harness: "claude" },
  });
  await until(() => items().at(-1)?.id === "just-now");
  expect(items()[0]!.id).toBe("old-dentist");
  client.onChat("infra");
  await until(() => client.getSnapshot().state.bots.infra?.partial !== true);
  expect(items().some(({ id }) => id === "old-dentist")).toBe(false);
  client.close();
  expect((await request("/api/bots/errands/past?item=nope")).status).toBe(404);
});

test("opening an old call loads what was around it and says that messages in between are missing", async () => {
  const client = createClient({ url: `ws://${server.url.host}/ws`, socket: (url) => new WebSocket(url) as never });
  const ids = () => (client.getSnapshot().state.bots.errands?.items ?? []).map(({ id }) => id);
  client.onChat("errands");
  const deadline = Date.now() + 5_000;
  while (ids().length < ITEMS_KEPT && Date.now() < deadline) await Bun.sleep(10);
  expect(ids()).toContain("early-call");
  expect(ids()).not.toContain("past-gap");
  await client.openAt("errands", "early-call", request);
  expect(ids().slice(0, 2)).toEqual(["old-dentist", "early-call"]);
  expect(ids().filter((id) => id === "past-gap")).toHaveLength(1);
  client.close();
});
