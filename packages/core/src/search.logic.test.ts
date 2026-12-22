import { expect, test } from "bun:test";
import type { ChatHits, SearchHit } from "./protocol.ts";
import { bestAndRest, excerpt, findNamed, kindsFound, namedChat } from "./search.logic.ts";

const entries = [
  { key: "infra", label: "infra", words: "infra domains and servers. Pay $12.20 to renew kausthubh.dev?" },
  { key: "errands", label: "errands", words: "errands books appointments dentist" },
  { key: "inbox", label: "inbox", words: "inbox gmail tidy unsubscribe. Told them the answer" },
  { key: "settings", label: "Settings", words: "plugins accounts phone theme appearance" },
];
const found = (query: string) => findNamed(entries, query).map((entry) => entry.key);

test("bots and settings places match by any word, whole or unfinished, with a name first", () => {
  expect(found("pay")).toEqual(["infra"]);
  expect(found("dentist errands")).toEqual(["errands"]);
  expect(found("inbx")).toEqual([]);
  expect(found("setings")).toEqual(["settings"]);
  expect(found("theme")).toEqual(["settings"]);
  expect(found("gmail")).toEqual(["inbox"]);
});

test("the start of a name finds it even when it is a common word, and the never finds theme or them", () => {
  expect(found("i")).toEqual(["infra", "inbox"]);
  expect(found("in")).toEqual(["infra", "inbox"]);
  expect(found("the")).toEqual([]);
  expect(found("the ")).toEqual([]);
  expect(found("")).toEqual([]);
});

test("an excerpt starts near the words that sit closest together and marks each one", () => {
  const text = `The rent was late. ${"Filler words go here. ".repeat(20)}The landlord raised the rent in May.`;
  const parts = excerpt(text, "landlord rent", 24, 90);
  expect(parts.map((part) => (part.hit ? `[${part.text}]` : part.text)).join("")).toBe(
    "…words go here. The [landlord] raised the [rent] in May.",
  );
  expect(excerpt("Meet José's café", "jose cafe", 24, 90).filter((part) => part.hit)).toHaveLength(2);
});

test("a search made only of common words looks for them as a phrase", () => {
  const said = [
    { key: "rent", label: "rent", words: "The rent is due in a week, so pay it" },
    { key: "trip", label: "trip", words: "A weekend trip, last week at the lake" },
    { key: "list", label: "list", words: "What's left: things to\ndo" },
  ];
  const phrase = (query: string) => findNamed(said, query).map(({ key }) => key);
  expect(phrase("a week")).toEqual(["rent"]);
  expect(phrase("to do")).toEqual(["list"]);
  expect(phrase("do to")).toEqual([]);
  expect(
    excerpt(`${"Filler words go here. ".repeat(20)}The rent is due in a week.`, "a week", 24, 90)
      .map((part) => (part.hit ? `[${part.text}]` : part.text))
      .join(""),
  ).toBe("…The rent is due in [a week].");
});

test("one word about time finds that word, and other small words alone find nothing", () => {
  const said = [
    { key: "rent", label: "rent", words: "The rent is due in a week" },
    { key: "trip", label: "trip", words: "A weekend trip" },
  ];
  expect(findNamed(said, "week").map(({ key }) => key)).toEqual(["rent"]);
  expect(findNamed(said, "due")).toHaveLength(1);
  expect(findNamed(said, "is")).toEqual([]);
});

test("a bot's name in a question means look in that chat, unless the question is only its name", () => {
  const bots = [
    { id: "school", name: "school" },
    { id: "b2", name: "Travel desk" },
  ];
  expect(namedChat("what did School say about the essay", bots)).toEqual({
    botId: "school",
    query: "what did about the essay",
  });
  expect(namedChat("travel desk boston flight", bots)).toEqual({ botId: "b2", query: "boston flight" });
  expect(namedChat("school", bots)).toBeNull();
  expect(namedChat("what did school say", bots)).toBeNull();
  expect(namedChat("preschool forms", bots)).toBeNull();
});

test("the best match stands alone, the rest stays with its chat, and one kind shows without a best match", () => {
  const hit = (kind: "message" | "card", itemId: string): SearchHit => ({
    kind,
    itemId,
    at: 1,
    mine: false,
    parts: [],
  });
  const chats: ChatHits[] = [
    { botId: "school", hits: [hit("message", "a"), hit("card", "b")] },
    { botId: "inbox", hits: [hit("message", "c")] },
  ];
  expect(kindsFound(chats)).toEqual([
    ["message", 2],
    ["card", 1],
  ]);
  const all = bestAndRest(chats, null);
  expect(all.best).toEqual({ botId: "school", hit: hit("message", "a") });
  expect(all.groups).toEqual([{ botId: "school", hits: [hit("card", "b")] }, chats[1]!]);
  expect(bestAndRest(chats, "card")).toEqual({
    best: null,
    groups: [{ botId: "school", hits: [hit("card", "b")] }],
  });
  expect(bestAndRest([], null)).toEqual({ best: null, groups: [] });
});
