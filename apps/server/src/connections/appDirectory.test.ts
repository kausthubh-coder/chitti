import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { directoryReader, plainAbout, searchApps } from "./appDirectory.logic.ts";
import { appDirectory } from "./appDirectory.ts";

const listed = [
  { slug: "gmail", name: "Gmail", description: "Gmail is Google's email service", authSchemes: ["OAUTH2"] },
  { slug: "googlecalendar", name: "Google Calendar", description: "Calendars", authSchemes: ["OAUTH2"] },
  { slug: "hackernews", name: "Hacker News", description: "News", authSchemes: ["NO_AUTH"] },
  { slug: "cal", name: "Cal", description: "Bookings", authSchemes: ["API_KEY"] },
  {
    slug: "emailable",
    name: "Emailable",
    description: 'Emailable is an email "verification" service, widely used by teams that send a great deal of email',
    authSchemes: ["API_KEY"],
    tools: [{ slug: "EMAILABLE_VERIFY", name: "Not an app", description: "Not a description" }],
  },
];

function read(value: unknown) {
  const reader = directoryReader();
  for (const line of JSON.stringify(value, null, 2).split("\n")) reader.line(line);
  return reader.apps;
}

test("the public list becomes apps with plain lines, without the ones that need no account", () => {
  expect(read(listed)).toEqual([
    { key: "gmail", name: "Gmail", about: "Read, search, draft and send email" },
    { key: "cal", name: "Google Calendar", about: "Read your calendar, add and move events" },
    { key: "calcom", name: "Cal", about: "Look up bookings and share your times" },
    { key: "emailable", name: "Emailable", about: 'Email "verification" service' },
  ]);
});

test("an app's line is its first clause, cut at a word", () => {
  expect(plainAbout("FRED", "FRED provides data from the Federal Reserve Bank of St. Louis. More.")).toBe(
    "Provides data from the Federal Reserve Bank of St. Louis",
  );
  expect(
    plainAbout("Tunes", "Tunes turns ideas or lyrics into generated songs for anyone to share and provides stems"),
  ).toBe("Turns ideas or lyrics into generated songs for anyone to share");
  expect(plainAbout("Acme", `Acme is a ${"very ".repeat(30)}long tool`).length).toBeLessThanOrEqual(80);
});

test("search finds an app by name or by what it does, well-known ones first", () => {
  const apps = [
    ...read(listed),
    ...Array.from({ length: 300 }, (_, i) => ({ key: `x${i}`, name: `Mailer ${i}`, about: "" })),
  ];
  expect(searchApps(apps, "g mail", 5).map(({ key }) => key)).toEqual(["gmail"]);
  expect(searchApps(apps, "email", 5).map(({ key }) => key)).toEqual(["emailable", "gmail"]);
  const music = [...["a", "b"].map((key) => ({ key, name: key, about: "Make music" }))];
  expect(
    searchApps([...music, { key: "spotify", name: "Spotify", about: "Find music" }], "music", 1).map(({ key }) => key),
  ).toEqual(["spotify"]);
  expect(searchApps(apps, "", 2).map(({ key }) => key)).toEqual(["gmail", "cal"]);
  expect(searchApps(apps, "nothing like it", 5)).toEqual([]);
});

test("the list is kept on disk, survives a failed refresh, and says so when there is none", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-apps-"));
  const file = join(home, "apps.json");
  const apps = Array.from({ length: 25 }, (_, i) => ({ key: `app${i}`, name: `App ${i}`, about: "Does things" }));
  let loads = 0;
  let at = 0;
  const failing = () => {
    loads++;
    return Promise.reject(new Error("offline"));
  };
  try {
    const offline = appDirectory({ file, load: failing, now: () => at });
    expect(await offline.search("app")).toEqual({
      apps: [],
      problem: "Chitti couldn't load the list of apps. Check the internet connection and try again.",
    });
    const first = appDirectory({ file, load: async () => apps, now: () => at });
    expect((await first.search("app 3")).apps[0]).toEqual({ key: "app3", name: "App 3", about: "Does things" });
    at = 30 * 24 * 60 * 60_000;
    const later = appDirectory({ file, load: failing, now: () => at });
    expect((await later.search("app 3")).apps[0]?.key).toBe("app3");
    await Bun.sleep(1);
    await later.search("app 4");
    expect(loads).toBe(2);
    expect(await later.find("app7")).toEqual({ key: "app7", name: "App 7", about: "Does things" });
    expect(later.nameOf("huggingface")).toBe("Huggingface");
    expect(later.nameOf("app7")).toBe("App 7");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("an app he already has keeps one name before and after the list loads", async () => {
  const listed = Array.from({ length: 25 }, (_, i) => ({ key: `app${i}`, name: `App ${i}`, about: "" }));
  const directory = appDirectory({ load: async () => [{ key: "cal", name: "Google Calendar", about: "" }, ...listed] });
  expect(directory.nameOf("cal")).toBe("Calendar");
  await directory.search("");
  expect(directory.nameOf("cal")).toBe("Calendar");
});
