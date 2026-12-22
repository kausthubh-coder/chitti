import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

export type KeySource = () => Promise<Buffer>;

export function encryptedFile<T>(file: string, key: KeySource, empty: () => T) {
  return {
    async load(): Promise<T> {
      if (!existsSync(file)) return empty();
      const raw = readFileSync(file);
      const decipher = createDecipheriv("aes-256-gcm", await key(), raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
    },
    async save(value: T) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", await key(), iv);
      const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
      writeFileSync(`${file}.tmp`, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    },
  };
}
