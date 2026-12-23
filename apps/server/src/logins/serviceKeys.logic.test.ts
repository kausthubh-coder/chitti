import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hideKeys, jsonWithoutKeys, KEY_HIDDEN, KEY_SHAPES, KEY_START } from "./serviceKeys.logic.ts";

const KEYS = {
  "google-maps": `${"AIza"}SyTestOnly-never-real_0123456789abc`,
  elevenlabs: `sk_${"0123456789abcdef".repeat(3)}`,
};

test("every key Chitti can save is hidden whole, in an address, and cut short", () => {
  for (const [service, key] of Object.entries(KEYS)) {
    expect(KEY_SHAPES[service as keyof typeof KEYS].test(key)).toBe(true);
    expect(hideKeys(`Your key: ${key}.`)).toBe(`Your key: ${KEY_HIDDEN}.`);
    expect(hideKeys(`https://x.test/?key%3D${key}&v=1`)).toBe(`https://x.test/?key%3D${KEY_HIDDEN}&v=1`);
    expect(hideKeys(`${key.slice(0, 20)}…`)).toBe(`${KEY_HIDDEN}…`);
  }
});

test("ordinary text that looks a little like a key stays", () => {
  const text = "task_0123456789abcdef, sk_live and AIza are fine";
  expect(hideKeys(text)).toBe(text);
});

test("a screen reply loses every key in its text and keeps its picture byte for byte", () => {
  const picture = `/9j/${KEYS["google-maps"]}/AA==`;
  const reply = {
    id: 1,
    result: {
      content: [
        { type: "text", text: `field ${KEYS["google-maps"]}` },
        { type: "image", data: picture, mimeType: "image/jpeg" },
      ],
      structuredContent: { rows: [{ data: KEYS.elevenlabs }] },
    },
  };
  expect(JSON.parse(jsonWithoutKeys(reply))).toEqual({
    id: 1,
    result: {
      content: [
        { type: "text", text: `field ${KEY_HIDDEN}` },
        { type: "image", data: picture, mimeType: "image/jpeg" },
      ],
      structuredContent: { rows: [{ data: KEY_HIDDEN }] },
    },
  });
});

test("the script that hides keys on pages looks for the same keys", () => {
  const mask = readFileSync(join(import.meta.dir, "../screen/maskExtension/mask.js"), "utf8");
  expect(mask).toContain(`const KEY = /${KEY_START.source}/;`);
  expect(mask).toContain(`const KEY_HIDDEN = ${JSON.stringify(KEY_HIDDEN)};`);
  const whole = new RegExp(/const WHOLE_KEY = \/(.+)\/;/.exec(mask)![1]!);
  for (const key of Object.values(KEYS)) expect(whole.exec(`x ${key}!`)?.[0]).toBe(key);
});
