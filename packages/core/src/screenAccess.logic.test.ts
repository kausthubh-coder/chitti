import { expect, test } from "bun:test";
import { DEFAULT_SCREEN_ACCESS, ScreenAccess } from "./protocol.ts";
import {
  grantScripts,
  NEW_BOT_SCREEN_ACCESS,
  screenAccessOf,
  screenControls,
  scriptsMissing,
} from "./screenAccess.logic.ts";

test("a new bot asks before downloads, and a bot saved before screen access keeps the old defaults", () => {
  expect(NEW_BOT_SCREEN_ACCESS).toEqual({ browser: true, mac: true, downloads: "ask" });
  expect(screenAccessOf({})).toEqual(DEFAULT_SCREEN_ACCESS);
  expect(screenAccessOf({ screenAccess: { browser: false, mac: true, downloads: "deny" } })).toEqual({
    browser: false,
    mac: true,
    downloads: "deny",
  });
});

test("each control shows its labels and changes only its own field", () => {
  const [chrome, mac, downloads] = screenControls(NEW_BOT_SCREEN_ACCESS);
  expect(chrome!.options.map((o) => o.label)).toEqual(["On", "Off"]);
  expect(mac!.options.map((o) => o.label)).toEqual(["Asks you", "Off"]);
  expect(downloads!.options.map((o) => o.label)).toEqual(["Asks you", "Does it", "Never"]);
  expect([chrome!.value, mac!.value, downloads!.value]).toEqual(["on", "ask", "ask"]);
  expect(chrome!.pick("off")).toEqual({ browser: false, mac: true, downloads: "ask" });
  expect(mac!.pick("off")).toEqual({ browser: true, mac: false, downloads: "ask" });
  expect(downloads!.pick("deny")).toEqual({ browser: true, mac: true, downloads: "deny" });
  expect(downloads!.pick("allow")).toEqual({ browser: true, mac: true, downloads: "allow" });
  for (const control of screenControls({ browser: false, mac: false, downloads: "allow" }))
    for (const option of control.options) expect(ScreenAccess.safeParse(control.pick(option.value)).success).toBe(true);
});

test("an old event with the retired Forms setting still replays, without it", () => {
  expect(ScreenAccess.parse({ browser: true, mac: true, downloads: "ask", forms: "allow" })).toEqual({
    browser: true,
    mac: true,
    downloads: "ask",
  });
  expect(ScreenAccess.safeParse({ browser: true, mac: true, downloads: "ask", other: 1 }).success).toBe(false);
});

test("script internet flips both ways, and the folders row shows only while folders are allowed", () => {
  const keys = (access: ScreenAccess) => screenControls(access).map((control) => control.key);
  expect(keys(NEW_BOT_SCREEN_ACCESS)).toEqual(["browser", "mac", "downloads", "internet", "jobAccounts"]);
  const internet = screenControls(NEW_BOT_SCREEN_ACCESS)[3]!;
  expect([internet.label, internet.value, internet.detail]).toEqual([
    "Internet for scripts",
    "off",
    "Its scripts stay offline",
  ]);
  expect(internet.options.map((o) => o.label)).toEqual(["Off", "On"]);
  const online = internet.pick("on");
  expect(online).toEqual({ ...NEW_BOT_SCREEN_ACCESS, scripts: { internet: true } });
  expect(screenControls(online)[3]!.detail).toBe("Its scripts can reach any site");
  expect(screenControls(online)[3]!.pick("off")).toEqual(NEW_BOT_SCREEN_ACCESS);

  const granted: ScreenAccess = {
    ...NEW_BOT_SCREEN_ACCESS,
    scripts: { internet: true, folders: ["/Users/k/dev/career-ops", "/Users/k/dev/notes"] },
  };
  const folders = screenControls(granted)[4]!;
  expect([folders.key, folders.label, folders.value, folders.detail]).toEqual([
    "folders",
    "Folders for scripts",
    "allowed",
    "Its scripts can also write in ~/dev/career-ops, ~/dev/notes",
  ]);
  expect(folders.options.map((o) => o.label)).toEqual(["Allowed", "Remove"]);
  expect(folders.pick("remove")).toEqual({ ...NEW_BOT_SCREEN_ACCESS, scripts: { internet: true } });
  expect(keys(folders.pick("remove"))).toEqual(["browser", "mac", "downloads", "internet", "jobAccounts"]);
  expect(screenControls(granted)[3]!.pick("off")).toEqual({
    ...NEW_BOT_SCREEN_ACCESS,
    scripts: { folders: ["/Users/k/dev/career-ops", "/Users/k/dev/notes"] },
  });
  for (const control of screenControls(granted))
    for (const option of control.options) expect(ScreenAccess.safeParse(control.pick(option.value)).success).toBe(true);
});

test("a grant adds only what was asked, keeps at most four folders, and knows what a bot already has", () => {
  const base: ScreenAccess = { browser: true, mac: true, downloads: "ask" };
  expect(grantScripts(base, { folder: "/Users/k/dev/a" })).toEqual({
    ...base,
    scripts: { folders: ["/Users/k/dev/a"] },
  });
  expect(grantScripts(base, { internet: true })).toEqual({ ...base, scripts: { internet: true } });
  const four = { ...base, scripts: { folders: ["/a", "/b", "/c", "/d"] } };
  expect(grantScripts(four, { folder: "/e" }).scripts?.folders).toEqual(["/b", "/c", "/d", "/e"]);
  expect(grantScripts(four, { folder: "/b" }).scripts?.folders).toEqual(["/a", "/b", "/c", "/d"]);
  expect(scriptsMissing(four, { folder: "/a" })).toBeNull();
  expect(scriptsMissing(four, { folder: "/a", internet: true })).toEqual({ internet: true });
  expect(scriptsMissing({ ...base, scripts: { internet: true } }, { internet: true })).toBeNull();
  expect(ScreenAccess.safeParse({ ...base, scripts: { folders: ["/a", "/b", "/c", "/d", "/e"] } }).success).toBe(false);
  expect(ScreenAccess.safeParse({ ...base, scripts: { internet: false } }).success).toBe(false);
});

test("accounts on job sites are on until he turns the switch off", () => {
  const row = (access: ScreenAccess) => screenControls(access).find(({ key }) => key === "jobAccounts")!;
  const shown = ({ label, value, detail }: ReturnType<typeof row>) => [label, value, detail];
  const label = "Create accounts on job sites";
  expect(shown(row(NEW_BOT_SCREEN_ACCESS))).toEqual([label, "on", "Saves logins in 1Password"]);
  const off = row(NEW_BOT_SCREEN_ACCESS).pick("off");
  expect(off).toEqual({ ...NEW_BOT_SCREEN_ACCESS, jobAccounts: false });
  expect(ScreenAccess.parse(off)).toEqual(off);
  expect(shown(row(off))).toEqual([label, "off", "Asks you before each one"]);
  expect(row(off).pick("on")).toEqual(NEW_BOT_SCREEN_ACCESS);
});
