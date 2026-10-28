import { createHash } from "node:crypto";

export const CHATGPT_EXTENSION_ID = "hehggadaopoacecdllhhajmbjkdcmajg";

export const NATIVE_HOST = "com.openai.codexextension";

export function chatgptExtensionUrl(chromeVersion: string) {
  const x = encodeURIComponent(`id=${CHATGPT_EXTENSION_ID}&installsource=ondemand&uc`);
  return `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${chromeVersion}&acceptformat=crx3&x=${x}`;
}

export function extensionId(publicKey: Uint8Array) {
  const hex = createHash("sha256").update(publicKey).digest("hex").slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join("");
}

function bytesFields(buffer: Uint8Array) {
  const fields: { number: number; bytes: Uint8Array }[] = [];
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = buffer[at++];
      if (byte === undefined) throw new Error("The CRX header is cut short");
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
  };
  while (at < buffer.length) {
    const tag = varint();
    const wire = tag % 8;
    if (wire === 0) varint();
    else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === 2) {
      const length = varint();
      fields.push({ number: Math.floor(tag / 8), bytes: buffer.subarray(at, at + length) });
      at += length;
    } else throw new Error("The CRX header has a field type it shouldn't");
  }
  return fields;
}

export function crxContents(crx: Uint8Array, id: string) {
  const view = new DataView(crx.buffer, crx.byteOffset, crx.byteLength);
  if (crx.length < 12 || new TextDecoder().decode(crx.subarray(0, 4)) !== "Cr24" || view.getUint32(4, true) !== 3)
    throw new Error("Not a CRX3 file");
  const headerEnd = 12 + view.getUint32(8, true);
  const proofs = bytesFields(crx.subarray(12, headerEnd)).filter((f) => f.number === 2 || f.number === 3);
  const key = proofs
    .map((proof) => bytesFields(proof.bytes).find((f) => f.number === 1)?.bytes)
    .find((candidate) => candidate && extensionId(candidate) === id);
  if (!key) throw new Error(`The CRX isn't signed with the key of ${id}`);
  return { key: Buffer.from(key).toString("base64"), zip: crx.subarray(headerEnd) };
}
