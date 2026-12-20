import { expect, test } from "bun:test";
import { DEFAULT_SCREEN_ACCESS, ScreenAccess } from "./protocol.ts";
import { NEW_BOT_SCREEN_ACCESS, screenAccessOf, screenControls, screenSummary } from "./screenAccess.logic.ts";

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
