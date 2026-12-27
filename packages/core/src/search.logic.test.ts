import { expect, test } from "bun:test";
import type { ChatHits, SearchHit } from "./protocol.ts";
import { bestAndRest, excerpt, findNamed, findRoutines, kindsFound, namedChat, splitByName } from "./search.logic.ts";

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

const keysOf = ({ named, rest }: { named: { key: string }[]; rest: { key: string }[] }) => ({
  named: named.map(({ key }) => key),
  rest: rest.map(({ key }) => key),
});

const routines = [
  { key: "weekly", label: "Morning cleanup report", words: "routine schedule Say what left the inbox" },
  { key: "cleanup", label: "Morning cleanup", words: "routine schedule Archive newsletters and promos" },
  { key: "end", label: "End of day", words: "routine schedule List what is still open" },
  { key: "start", label: "Start of day", words: "routine schedule Read the calendar" },
];
const routinesFound = (query: string) => keysOf(findRoutines(routines, query));

test("only an exact word of a name puts it first; what it is about, a typo and short words come after", () => {
  const places = [
    { key: "rules", label: "Rules", words: "permissions approvals" },
    { key: "notifications", label: "Notifications", words: "sound banner" },
    { key: "look", label: "Look", words: "theme dark light" },
  ];
  const split = (query: string) => keysOf(splitByName(places, query));
  expect(split("notifications")).toEqual({ named: ["notifications"], rest: [] });
  expect(split("notif")).toEqual({ named: ["notifications"], rest: [] });
  expect(split("rule")).toEqual({ named: ["rules"], rest: [] });
  expect(split("dark")).toEqual({ named: [], rest: ["look"] });
  expect(split("roles")).toEqual({ named: [], rest: ["rules"] });
  expect(split("no")).toEqual({ named: [], rest: ["notifications"] });
  expect(split("the")).toEqual({ named: [], rest: [] });
  expect(split("")).toEqual({ named: [], rest: [] });
});

test("a routine is found by its name with the closest name first, and by what it does", () => {
  expect(routinesFound("morning cleanup")).toEqual({ named: ["cleanup", "weekly"], rest: [] });
  expect(routinesFound("newsletters")).toEqual({ named: [], rest: ["cleanup"] });
  expect(routinesFound("routine").named).toEqual([]);
  expect(routinesFound("routine").rest).toHaveLength(4);
});

test("one word out of a long name, or a word that only means the same, stays below the messages", () => {
  const school = [
    { key: "moodle", label: "Check Moodle for new work", words: "routine schedule" },
    { key: "mail", label: "WebAssign mail", words: "routine schedule" },
  ];
  const split = (query: string) => keysOf(findRoutines(school, query));
  expect(split("new")).toEqual({ named: [], rest: ["moodle"] });
  expect(split("check moodle")).toEqual({ named: ["moodle"], rest: [] });
  expect(split("inbox")).toEqual({ named: [], rest: ["mail"] });
  expect(split("mail")).toEqual({ named: ["mail"], rest: [] });
});

test("run or pause before a routine's name finds that routine, and those words alone find none", () => {
  expect(routinesFound("run morning cleanup").named).toEqual(["cleanup", "weekly"]);
  expect(routinesFound("Turn off end of day").named).toEqual(["end"]);
  expect(routinesFound("start of day").named).toEqual(["start"]);
  expect(routinesFound("run")).toEqual({ named: [], rest: [] });
  expect(routinesFound("pause ")).toEqual({ named: [], rest: [] });
});

test("names never push more than three rows above the messages", () => {
  const checks = ["mail", "grades", "bills", "news"].map((what) => ({
    key: what,
    label: `Check ${what}`,
    words: "routine schedule",
  }));
  const { named, rest } = keysOf(findRoutines(checks, "check"));
  expect(named).toEqual(["mail", "grades", "bills"]);
  expect(rest).toEqual(["news"]);
});
