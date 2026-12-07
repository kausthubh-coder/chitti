import { Database } from "bun:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync } from "node:fs";
import type { WebAuthnCredential } from "@simplewebauthn/server";

const CODE_MS = 10 * 60_000;
const ATTEMPTS_PER_CODE = 8;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const SESSION_MS = SESSION_SECONDS * 1_000;
const DEVICE_ACTIVITY_MS = 60_000;
const COOKIE = "__Host-chitti_device";
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const digestPublicKey = (value: Uint8Array) => `android:${createHash("sha256").update(value).digest("hex")}`;

export function deviceCookie(token: string) {
  return `${COOKIE}=${token}; Max-Age=${SESSION_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

export function codeAttemptLimit() {
  return Response.json(
    { error: "Too many attempts for that code. Get a new one in Settings → Devices." },
    { status: 429, headers: { "cache-control": "no-store" } },
  );
}

type DeviceKind = "web" | "android";

type DeviceRecord = {
  id: string;
  credentialId: string;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
};

export function openDeviceStore(path: string, rpId: string, now = Date.now) {
  const db = new Database(path, { create: true, strict: true });
  chmodSync(path, 0o600);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      rp TEXT NOT NULL,
      email TEXT NOT NULL,
      kind TEXT NOT NULL,
      credentialId TEXT NOT NULL,
      publicKey BLOB NOT NULL,
      counter INTEGER NOT NULL,
      name TEXT NOT NULL,
      addedAt INTEGER NOT NULL,
      lastUsedAt INTEGER NOT NULL,
      removedAt INTEGER,
      UNIQUE (rp, credentialId)
    );
    CREATE TABLE IF NOT EXISTS device_sessions (
      hash TEXT PRIMARY KEY,
      deviceId TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      expiresAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS device_sessions_device ON device_sessions(deviceId);
    CREATE TABLE IF NOT EXISTS device_codes (
      hash TEXT PRIMARY KEY,
      rp TEXT NOT NULL,
      expiresAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS device_events (
      seq INTEGER PRIMARY KEY,
      at INTEGER NOT NULL,
      type TEXT NOT NULL,
      deviceId TEXT NOT NULL,
      rp TEXT NOT NULL
    );
  `);

  const event = db.query("INSERT INTO device_events (at, type, deviceId, rp) VALUES (?, ?, ?, ?)");
  const codeExpiry = db.query<{ expiresAt: number }, [string, string, number]>(
    "SELECT expiresAt FROM device_codes WHERE rp = ? AND hash = ? AND expiresAt > ?",
  );
  const enrollmentAttempts = new Map<string, { count: number; expiresAt: number }>();
  const updateSession = db.query("UPDATE device_sessions SET expiresAt = ? WHERE hash = ?");
  const missing = { deviceId: null, expiresAt: 0, cookie: null, removed: false, activityChanged: false };
  const updateLastUsed = db.query("UPDATE devices SET lastUsedAt = ? WHERE id = ?");
  const recordActivity = db.query("UPDATE devices SET lastUsedAt = ? WHERE id = ? AND lastUsedAt <= ?");
  const insertSession = db.query("INSERT INTO device_sessions (hash, deviceId, expiresAt) VALUES (?, ?, ?)");
  const expireSessions = db.query("DELETE FROM device_sessions WHERE expiresAt <= ?");

  function startSession(id: string, at: number) {
    const token = randomBytes(32).toString("base64url");
    expireSessions.run(at);
    insertSession.run(digest(token), id, at + SESSION_MS);
    event.run(at, "device.signed-in", id, rpId);
    return { token, expiresAt: at + SESSION_MS };
  }

  function addDevice(
    hash: string,
    email: string,
    name: string,
    kind: DeviceKind,
    credential: WebAuthnCredential,
    at: number,
  ) {
    if (!codeExpiry.get(rpId, hash, at)) return null;
    const id = randomUUID();
    const { changes } = db
      .query(
        "INSERT INTO devices (id, rp, email, kind, credentialId, publicKey, counter, name, addedAt, lastUsedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(rp, credentialId) DO NOTHING",
      )
      .run(id, rpId, email, kind, credential.id, credential.publicKey, credential.counter, name, at, at);
    if (!changes) return null;
    db.query("DELETE FROM device_codes WHERE hash = ?").run(hash);
    enrollmentAttempts.delete(hash);
    event.run(at, "device.enrolled", id, rpId);
    return id;
  }

  return {
    rpId,
    issueCode: db.transaction(() => {
      const at = now();
      db.query("DELETE FROM device_codes WHERE expiresAt <= ?").run(at);
      for (const [hash, attempt] of enrollmentAttempts) if (attempt.expiresAt <= at) enrollmentAttempts.delete(hash);
      const chars = Array.from(randomBytes(16), (byte) => ALPHABET[byte & 31]).join("");
      const expiresAt = at + CODE_MS;
      db.query("INSERT INTO device_codes VALUES (?, ?, ?)").run(digest(chars), rpId, expiresAt);
      return { code: chars.match(/.{4}/g)!.join("-"), expiresAt };
    }),
    beginEnrollment(code: string) {
      const normalized = code.toUpperCase().replace(/[\s-]/g, "");
      if (normalized.length !== 16) return null;
      const hash = digest(normalized);
      const record = codeExpiry.get(rpId, hash, now());
      if (!record) return null;
      const count = enrollmentAttempts.get(hash)?.count ?? 0;
      if (count >= ATTEMPTS_PER_CODE) return { limited: true } as const;
      enrollmentAttempts.set(hash, { count: count + 1, expiresAt: record.expiresAt });
      return { limited: false, hash, expiresAt: record.expiresAt } as const;
    },
    list(email?: string, currentId?: string) {
      const devices = db
        .query<
          { id: string; name: string; addedAt: number; lastUsedAt: number; email: string; kind: DeviceKind },
          [string, string | null, string | null]
        >(
          `SELECT id, name, addedAt, lastUsedAt, email, kind FROM devices
           WHERE rp = ? AND removedAt IS NULL AND (? IS NULL OR email = ?) ORDER BY addedAt DESC, id`,
        )
        .all(rpId, email ?? null, email ?? null);
      return devices.map(({ email, kind, ...device }) => ({
        ...device,
        current: device.id === currentId,
        route: kind === "android" ? ("android" as const) : email ? ("access" as const) : ("public" as const),
      }));
    },
    has(id: string) {
      return db.query("SELECT 1 FROM devices WHERE id = ? AND rp = ? AND removedAt IS NULL").get(id, rpId) !== null;
    },
    removedNativeIds() {
      return db
        .query<{ id: string }, []>("SELECT id FROM devices WHERE kind = 'android' AND removedAt IS NOT NULL")
        .all();
    },
    wasRemovedNative(id: string) {
      return (
        db.query("SELECT 1 FROM devices WHERE id = ? AND kind = 'android' AND removedAt IS NOT NULL").get(id) !== null
      );
    },
    credentials(email: string) {
      return db
        .query<{ id: string }, [string, string]>(
          "SELECT credentialId AS id FROM devices WHERE rp = ? AND email = ? AND kind = 'web' AND removedAt IS NULL",
        )
        .all(rpId, email);
    },
    credential(email: string, credentialId: string) {
      return db
        .query<DeviceRecord, [string, string, string]>(
          "SELECT id, credentialId, publicKey, counter FROM devices WHERE rp = ? AND email = ? AND kind = 'web' AND removedAt IS NULL AND credentialId = ?",
        )
        .get(rpId, email, credentialId);
    },
    enroll: db.transaction((hash: string, email: string, name: string, credential: WebAuthnCredential) => {
      const at = now();
      const id = addDevice(hash, email, name, "web", credential, at);
      return id && startSession(id, at).token;
    }).immediate,
    enrollNative: db.transaction((hash: string, email: string, name: string, publicKey: Uint8Array<ArrayBuffer>) =>
      addDevice(hash, email, name, "android", { publicKey, id: digestPublicKey(publicKey), counter: 0 }, now()),
    ).immediate,
    nativeKey(id: string, email: string | null) {
      return (
        db
          .query<{ publicKey: Uint8Array<ArrayBuffer> }, [string, string, string | null, string | null]>(
            "SELECT publicKey FROM devices WHERE id = ? AND rp = ? AND (? IS NULL OR email = ?) AND kind = 'android' AND removedAt IS NULL",
          )
          .get(id, rpId, email, email)?.publicKey ?? null
      );
    },
    signInNative: db.transaction((id: string) => {
      const at = now();
      db.query("DELETE FROM device_sessions WHERE deviceId = ?").run(id);
      updateLastUsed.run(at, id);
      return startSession(id, at);
    }).immediate,
    signIn: db.transaction((device: DeviceRecord, newCounter: number) => {
      const at = now();
      const { changes } = db
        .query(
          "UPDATE devices SET counter = ?, lastUsedAt = ? WHERE id = ? AND rp = ? AND removedAt IS NULL AND counter = ?",
        )
        .run(newCounter, at, device.id, rpId, device.counter);
      return changes ? startSession(device.id, at).token : null;
    }).immediate,
    session: db.transaction(
      (cookie: string, nativeToken: string | null, email: string | null, trackActivity = true) => {
        const kind: DeviceKind = nativeToken === null ? "web" : "android";
        const token = nativeToken ?? /(?:^|;\s*)__Host-chitti_device=([A-Za-z0-9_-]{43})(?:;|$)/.exec(cookie)?.[1];
        if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return missing;
        const hash = digest(token);
        const at = now();
        const session = db
          .query<
            { deviceId: string; expiresAt: number; removedAt: number | null },
            [string, string, string | null, string | null, DeviceKind]
          >(
            `SELECT s.deviceId, s.expiresAt, d.removedAt FROM device_sessions s JOIN devices d ON d.id = s.deviceId
           WHERE s.hash = ? AND d.rp = ? AND (? IS NULL OR d.email = ?) AND d.kind = ?`,
          )
          .get(hash, rpId, email, email, kind);
        if (!session) return missing;
        if (session.removedAt !== null) return { ...missing, removed: true };
        if (session.expiresAt <= at) return missing;
        const expiresAt = at + SESSION_MS;
        updateSession.run(expiresAt, hash);
        const activityChanged =
          trackActivity && recordActivity.run(at, session.deviceId, at - DEVICE_ACTIVITY_MS).changes > 0;
        return {
          activityChanged,
          deviceId: session.deviceId,
          expiresAt,
          cookie: kind === "web" ? deviceCookie(token) : null,
          removed: false,
        };
      },
    ),
    rename(id: string, name: string, email?: string) {
      return (
        db
          .query(
            "UPDATE devices SET name = ? WHERE id = ? AND rp = ? AND removedAt IS NULL AND (? IS NULL OR email = ?)",
          )
          .run(name, id, rpId, email ?? null, email ?? null).changes > 0
      );
    },
    remove: db.transaction((id: string, email?: string) => {
      const at = now();
      const removed = db
        .query<{ kind: DeviceKind }, [number, string, string, string, string | null, string | null]>(
          `UPDATE devices SET removedAt = ?, credentialId = ?, publicKey = X'', name = ''
           WHERE id = ? AND rp = ? AND removedAt IS NULL AND (? IS NULL OR email = ?) RETURNING kind`,
        )
        .get(at, `removed:${id}`, id, rpId, email ?? null, email ?? null);
      if (removed) event.run(at, "device.removed", id, rpId);
      return removed;
    }).immediate,
    close: () => db.close(),
  };
}

export type DeviceStore = ReturnType<typeof openDeviceStore>;
