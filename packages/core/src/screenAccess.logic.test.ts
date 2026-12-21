import { expect, test } from "bun:test";
import { DEFAULT_SCREEN_ACCESS, ScreenAccess } from "./protocol.ts";
import {
  formsAlwaysOffered,
  formsUnasked,
  grantScripts,
  NEW_BOT_SCREEN_ACCESS,
  screenAccessOf,
  screenControls,
  screenSummary,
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
  expect(mac!.options.map((o) => o.label)).toEqual(["Ask", "Off"]);
  expect(downloads!.options.map((o) => o.label)).toEqual(["Ask", "Allow", "Never"]);
  expect([chrome!.value, mac!.value, downloads!.value]).toEqual(["on", "ask", "ask"]);
  expect(chrome!.pick("off")).toEqual({ browser: false, mac: true, downloads: "ask" });
  expect(mac!.pick("off")).toEqual({ browser: true, mac: false, downloads: "ask" });
  expect(downloads!.pick("deny")).toEqual({ browser: true, mac: true, downloads: "deny" });
  expect(downloads!.pick("allow")).toEqual({ browser: true, mac: true, downloads: "allow" });
  for (const control of screenControls({ browser: false, mac: false, downloads: "allow" }))
    for (const option of control.options) expect(ScreenAccess.safeParse(control.pick(option.value)).success).toBe(true);
});

test("the summary names what the bot can use", () => {
  expect(screenSummary(NEW_BOT_SCREEN_ACCESS)).toBe("Chrome, Mac apps, downloads ask first");
  expect(screenSummary({ browser: true, mac: false, downloads: "allow" })).toBe("Chrome, downloads allowed");
  expect(screenSummary({ browser: false, mac: false, downloads: "deny" })).toBe("No screen access");
});

test("the forms control keeps asking until he allows it, and says what still asks", () => {
  const forms = screenControls(NEW_BOT_SCREEN_ACCESS)[3]!;
  expect([forms.label, forms.value, forms.detail]).toEqual([
    "Forms and uploads",
    "ask",
    "Asks before it submits a form or shares a file",
  ]);
  expect(forms.options.map((o) => o.label)).toEqual(["Ask", "Allow"]);
  const allowed = forms.pick("allow");
  expect(allowed).toEqual({ browser: true, mac: true, downloads: "ask", forms: "allow" });
  expect(screenControls(allowed)[3]!.detail).toBe(
    "Submits forms and shares its files itself. Payments, sends, posts and deletes still ask",
  );
  expect(screenControls(allowed)[3]!.pick("ask")).toEqual({ browser: true, mac: true, downloads: "ask", forms: "ask" });
  expect(screenSummary(allowed)).toBe("Chrome, Mac apps, downloads ask first, forms without asking");
});

test("a bot allowed to submit forms does it unasked only for a form or its own file in a chat he started", () => {
  const allow = { ...DEFAULT_SCREEN_ACCESS, forms: "allow" as const };
  const chat = { type: "chat" as const };
  const tab = (control: string, file?: "select" | "submit") => ({
    kind: "tab" as const,
    origin: "https://job-boards.greenhouse.io",
    control,
    ...(file ? { file: { id: "resume", step: file, transfer: "immediate" as const } } : {}),
  });
  const submit = { action: "submit" as const, screenAction: tab("Submit application") };
  expect(formsUnasked(allow, chat, submit)).toBe(true);
  expect(formsUnasked(allow, { type: "card", cardId: "c1" }, submit)).toBe(true);
  expect(formsUnasked(allow, chat, { action: "other", screenAction: tab("Resume/CV* · Attach", "select") })).toBe(true);
  expect(formsUnasked(allow, chat, { action: "submit", screenAction: tab("Save") })).toBe(true);

  expect(formsUnasked(DEFAULT_SCREEN_ACCESS, chat, submit)).toBe(false);
  expect(formsUnasked({ ...allow, forms: "ask" }, chat, submit)).toBe(false);
  expect(formsUnasked(allow, { type: "routine", routineId: "r1" }, submit)).toBe(false);
  expect(formsUnasked(allow, { type: "signal", kind: "gmail", signalId: "s1" }, submit)).toBe(false);
  expect(formsUnasked(allow, { type: "handoff", fromBotId: "jobs" }, submit)).toBe(false);
  expect(formsUnasked(allow, chat, { action: "pay", screenAction: tab("Submit") })).toBe(false);
  expect(formsUnasked(allow, chat, { action: "send", screenAction: tab("Submit") })).toBe(false);
  expect(formsUnasked(allow, chat, { action: "other", screenAction: tab("Continue") })).toBe(false);
  expect(formsUnasked(allow, chat, { action: "submit" })).toBe(false);
  expect(
    formsUnasked(allow, chat, {
      action: "submit",
      screenAction: { kind: "desktop", bundleId: "com.apple.mail", control: "Submit" },
    }),
  ).toBe(false);
  for (const control of [
    "Pay now",
    "Submit payment",
    "Place order",
    "Buy",
    "Complete purchase",
    "Checkout",
    "Subscribe",
    "Donate",
    "Book now",
    "Delete",
    "Remove account",
    "Send",
    "Post",
    "Publish",
    "Confirm",
  ])
    expect(formsUnasked(allow, chat, { action: "submit", screenAction: tab(control) })).toBe(false);
});

test("an approval offers Always allow only where the Forms setting would have approved it", () => {
  const chat = { type: "chat" as const };
  const tab = (control: string) => ({ kind: "tab" as const, origin: "https://www.linkedin.com", control });
  const save = { action: "submit" as const, origin: chat, screenAction: tab("Save") };
  expect(formsAlwaysOffered(DEFAULT_SCREEN_ACCESS, save)).toBe(true);
  expect(
    formsAlwaysOffered(DEFAULT_SCREEN_ACCESS, {
      action: "other",
      origin: { type: "card", cardId: "c1" },
      screenAction: { ...tab("Add an image"), file: { id: "cover", step: "select", transfer: "immediate" } },
    }),
  ).toBe(true);

  expect(formsAlwaysOffered({ ...DEFAULT_SCREEN_ACCESS, forms: "allow" }, save)).toBe(false);
  expect(formsAlwaysOffered(DEFAULT_SCREEN_ACCESS, { ...save, origin: undefined })).toBe(false);
  expect(formsAlwaysOffered(DEFAULT_SCREEN_ACCESS, { ...save, origin: { type: "routine", routineId: "r1" } })).toBe(
    false,
  );
  expect(formsAlwaysOffered(DEFAULT_SCREEN_ACCESS, { ...save, action: "pay" })).toBe(false);
  expect(formsAlwaysOffered(DEFAULT_SCREEN_ACCESS, { ...save, action: "send" })).toBe(false);
  expect(formsAlwaysOffered(DEFAULT_SCREEN_ACCESS, { ...save, screenAction: tab("Post") })).toBe(false);
  expect(formsAlwaysOffered(DEFAULT_SCREEN_ACCESS, { ...save, screenAction: undefined })).toBe(false);
});

test("script internet flips both ways, and the folders row shows only while folders are allowed", () => {
  const keys = (access: ScreenAccess) => screenControls(access).map((control) => control.key);
  expect(keys(NEW_BOT_SCREEN_ACCESS)).toEqual(["browser", "mac", "downloads", "forms", "internet"]);
  const internet = screenControls(NEW_BOT_SCREEN_ACCESS)[4]!;
  expect([internet.label, internet.value, internet.detail]).toEqual([
    "Script internet",
    "off",
    "Its scripts stay offline",
  ]);
  expect(internet.options.map((o) => o.label)).toEqual(["Off", "On"]);
  const online = internet.pick("on");
  expect(online).toEqual({ ...NEW_BOT_SCREEN_ACCESS, scripts: { internet: true } });
  expect(screenControls(online)[4]!.detail).toBe("Its scripts can reach any site");
  expect(screenControls(online)[4]!.pick("off")).toEqual(NEW_BOT_SCREEN_ACCESS);

  const granted: ScreenAccess = {
    ...NEW_BOT_SCREEN_ACCESS,
    scripts: { internet: true, folders: ["/Users/k/dev/career-ops", "/Users/k/dev/notes"] },
  };
  const folders = screenControls(granted)[5]!;
  expect([folders.key, folders.label, folders.value, folders.detail]).toEqual([
    "folders",
    "Script folders",
    "allowed",
    "Its scripts can also write in ~/dev/career-ops, ~/dev/notes",
  ]);
  expect(folders.options.map((o) => o.label)).toEqual(["Allowed", "Remove"]);
  expect(folders.pick("remove")).toEqual({ ...NEW_BOT_SCREEN_ACCESS, scripts: { internet: true } });
  expect(keys(folders.pick("remove"))).toEqual(["browser", "mac", "downloads", "forms", "internet"]);
  expect(screenControls(granted)[4]!.pick("off")).toEqual({
    ...NEW_BOT_SCREEN_ACCESS,
    scripts: { folders: ["/Users/k/dev/career-ops", "/Users/k/dev/notes"] },
  });
  for (const control of screenControls(granted))
    for (const option of control.options) expect(ScreenAccess.safeParse(control.pick(option.value)).success).toBe(true);
  expect(screenSummary(granted)).toBe(
    "Chrome, Mac apps, downloads ask first, script internet, scripts write in ~/dev/career-ops, ~/dev/notes",
  );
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
