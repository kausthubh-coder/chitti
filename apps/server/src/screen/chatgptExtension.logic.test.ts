import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { CHATGPT_EXTENSION_ID, chatgptExtensionUrl, crxContents, extensionId } from "./chatgptExtension.logic.ts";

const publicKey = (bits = 2048) =>
  new Uint8Array(
    generateKeyPairSync("rsa", { modulusLength: bits }).publicKey.export({ type: "spki", format: "der" }) as Buffer,
  );

function varint(value: number) {
  const out: number[] = [];
  while (value >= 0x80) {
    out.push((value % 0x80) | 0x80);
    value = Math.floor(value / 0x80);
  }
  out.push(value);
  return out;
}

const field = (number: number, bytes: Uint8Array) => [...varint(number * 8 + 2), ...varint(bytes.length), ...bytes];

function crx(keys: { field: number; key: Uint8Array }[], zip: Uint8Array) {
  const header = new Uint8Array([
    ...keys.flatMap((k) => field(k.field, new Uint8Array([...field(1, k.key), ...field(2, new Uint8Array(8))]))),
    ...field(10000, new Uint8Array([...field(1, new Uint8Array(16))])),
  ]);
  const prefix = new Uint8Array(12);
  prefix.set(new TextEncoder().encode("Cr24"));
  new DataView(prefix.buffer).setUint32(4, 3, true);
  new DataView(prefix.buffer).setUint32(8, header.length, true);
  return new Uint8Array([...prefix, ...header, ...zip]);
}

test("the extension id is the first half of the key's SHA-256 in letters a to p", () => {
  const id = extensionId(new TextEncoder().encode("key"));
  expect(id).toMatch(/^[a-p]{32}$/);
  expect(extensionId(new TextEncoder().encode("key"))).toBe(id);
});

test("a Web Store CRX gives the key that matches its extension id, and the zip after the header", () => {
  const store = publicKey();
  const publisher = publicKey();
  const zip = new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]);
  const file = crx(
    [
      { field: 2, key: store },
      { field: 2, key: publisher },
    ],
    zip,
  );
  const contents = crxContents(file, extensionId(publisher));
  expect(contents.key).toBe(Buffer.from(publisher).toString("base64"));
  expect([...contents.zip]).toEqual([...zip]);
});

test("a CRX signed by someone else, or not a CRX3 at all, is refused", () => {
  const file = crx([{ field: 2, key: publicKey() }], new Uint8Array([1]));
  expect(() => crxContents(file, CHATGPT_EXTENSION_ID)).toThrow(
    `The CRX isn't signed with the key of ${CHATGPT_EXTENSION_ID}`,
  );
  expect(() => crxContents(new TextEncoder().encode("PK\u0003\u0004 not a crx"), CHATGPT_EXTENSION_ID)).toThrow(
    "Not a CRX3 file",
  );
});

test("the download asks the Web Store for the ChatGPT extension built for this Chrome", () => {
  expect(chatgptExtensionUrl("155.0.8059.86")).toBe(
    "https://clients2.google.com/service/update2/crx?response=redirect&prodversion=155.0.8059.86&acceptformat=crx3&x=id%3Dhehggadaopoacecdllhhajmbjkdcmajg%26installsource%3Dondemand%26uc",
  );
});
