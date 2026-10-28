import { expect, test } from "bun:test";
import { parseWhen, phoneText } from "./phone.logic.ts";

const NOW = new Date("2026-10-27T09:00").getTime();

test("times are read as the Mac's local time", () => {
  expect(parseWhen("2026-10-28T6:30", NOW)).toBe(new Date(2026, 9, 28, 6, 30).getTime());
  expect(parseWhen("2026-10-28 18:05", NOW)).toBe(new Date(2026, 9, 28, 18, 5).getTime());
  expect(parseWhen("2026-10-28", NOW)).toBe(new Date(2026, 9, 28).getTime());
  expect(parseWhen("2026-10-28T06:30:00-04:00", NOW)).toBe(Date.parse("2026-10-28T10:30:00Z"));
  expect(parseWhen("next tuesday", NOW)).toBeNull();
  expect(parseWhen("2020-01-01", NOW)).toBeNull();
});

test("phone answers read like a person wrote them", () => {
  expect(
    phoneText("device", "status", { battery: 41.6, charging: true, network: "Wi-Fi", ringer: "vibrate" }, NOW),
  ).toBe("Battery 42%, charging. Network: Wi-Fi. Ringer: vibrate.");
  expect(
    phoneText(
      "location",
      "here",
      { lat: 35.78431, lng: -78.68211, accuracy: 12.4, at: NOW - 3 * 60_000, address: "2101 Hillsborough St, Raleigh" },
      NOW,
    ),
  ).toBe("His phone is at 2101 Hillsborough St, Raleigh (35.78431, -78.68211), within about 12 m, 3 minutes ago.");
  expect(phoneText("focus", "set", { mode: "priority" }, NOW)).toBe("Do Not Disturb is on (priority only).");
  expect(
    phoneText(
      "notifications",
      "recent",
      [{ app: "Amazon", title: "Delivered", text: "Your package was left at the front door", at: NOW }],
      NOW,
    ),
  ).toBe("- Tue, Oct 27 at 9:00 AM Amazon: Delivered — Your package was left at the front door");
  expect(
    phoneText(
      "contacts",
      "search",
      [{ name: "Priya Shah", phones: [{ number: "+19195550199", type: "mobile" }], emails: ["priya@ncsu.edu"] }],
      NOW,
    ),
  ).toBe("- Priya Shah: +19195550199 (mobile) · priya@ncsu.edu");
});

test("a phone answer in the wrong shape is an error, not garbage for the bot", () => {
  expect(() => phoneText("device", "status", { battery: "full" }, NOW)).toThrow();
});

test("turning Do Not Disturb off says so when his own Do Not Disturb stays on", () => {
  expect(phoneText("focus", "set", { mode: "off" }, NOW, { on: false })).toBe("Do Not Disturb is off.");
  expect(phoneText("focus", "set", { mode: "priority" }, NOW, { on: false })).toBe(
    "Chitti turned its own Do Not Disturb off, but his phone still has Do Not Disturb on from him or a schedule. Only he can turn that off.",
  );
});
