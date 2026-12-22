import { Database } from "bun:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync } from "node:fs";
import type { DeviceRoute } from "@chitti/core/protocol";
import type { WebAuthnCredential } from "@simplewebauthn/server";

const CODE_MS = 10 * 60_000;
const ATTEMPTS_PER_CODE = 8;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const SESSION_MS = SESSION_SECONDS * 1_000;
const DEVICE_ACTIVITY_MS = 60_000;
const PAIRING_MS = 120_000;
const COOKIE = "__Host-chitti_device";
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const digestPublicKey = (value: Uint8Array) => `android:${createHash("sha256").update(value).digest("hex")}`;

export function deviceCookie(token: string) {
  return `${COOKIE}=${token}; Max-Age=${SESSION_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

export function codeAttemptLimit() {
  return Response.json(
    { error: "Too many attempts for that code. Get a new one in Settings, Mac and devices." },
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
type PendingPhone = {
  requestId: string;
  email: string;
  name: string;
  route: DeviceRoute;
  match: string;
  expiresAt: number;
  codeMadeAt: number;
  publicKey: Uint8Array<ArrayBuffer>;
};

export function openDeviceStore(path: string, rpId: string, now = Date.now) {
  const db = new Database(path, { create: true, strict: true });
  chmodSync(path, 0o600);
  const columns = (table: string) =>
    new Set(
      db
        .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
        .all()
        .map(({ name }) => name),
    );
  const pendingColumns = columns("pending_phones");
  if (pendingColumns.size > 0 && !pendingColumns.has("codeMadeAt")) db.exec("DROP TABLE pending_phones");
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
    CREATE TABLE IF NOT EXISTS pending_phones (
      requestId TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      route TEXT NOT NULL,
      match TEXT NOT NULL,
      expiresAt INTEGER NOT NULL,
      codeMadeAt INTEGER NOT NULL,
      publicKey BLOB NOT NULL
    );
  `);
  const deviceColumns = columns("devices");
  if (!deviceColumns.has("lastRoute")) db.exec("ALTER TABLE devices ADD COLUMN lastRoute TEXT");
  if (!deviceColumns.has("lastRouteAt")) db.exec("ALTER TABLE devices ADD COLUMN lastRouteAt INTEGER");
  if (!columns("device_codes").has("purpose")) db.exec("ALTER TABLE device_codes ADD COLUMN purpose TEXT");

  const event = db.query("INSERT INTO device_events (at, type, deviceId, rp) VALUES (?, ?, ?, ?)");
  const codeExpiry = db.query<{ expiresAt: number }, [string, string, number, DeviceKind]>(
    "SELECT expiresAt FROM device_codes WHERE rp = ? AND hash = ? AND expiresAt > ? AND (purpose IS NULL OR purpose = ?)",
  );
  const enrollmentAttempts = new Map<string, { count: number; expiresAt: number }>();
  const updateSession = db.query("UPDATE device_sessions SET expiresAt = ? WHERE hash = ?");
  const missing = { deviceId: null, expiresAt: 0, cookie: null, removed: false, activityChanged: false };
  const updateLastUsed = db.query("UPDATE devices SET lastUsedAt = ? WHERE id = ?");
  const recordActivity = db.query("UPDATE devices SET lastUsedAt = ? WHERE id = ? AND lastUsedAt <= ?");
  const insertSession = db.query("INSERT INTO device_sessions (hash, deviceId, expiresAt) VALUES (?, ?, ?)");
  const expireSessions = db.query("DELETE FROM device_sessions WHERE expiresAt <= ?");
  const expirePhones = db.query("DELETE FROM pending_phones WHERE expiresAt <= ?");
  const deniedPhones = new Map<string, { email: string; expiresAt: number }>();
  const pendingPhone = db.query<PendingPhone, [string, number]>(
    "SELECT * FROM pending_phones WHERE requestId = ? AND expiresAt > ?",
  );
  const purgePending = (at: number) => {
    expirePhones.run(at);
    for (const [id, denial] of deniedPhones) if (denial.expiresAt <= at) deniedPhones.delete(id);
  };
  purgePending(now());
  const pendingTimer = setInterval(() => purgePending(now()), 1_000).unref();
  const recordRoute = db.query(
    "UPDATE devices SET lastRoute = ?, lastRouteAt = ? WHERE id = ? AND (? IS NOT lastRoute OR lastRouteAt <= ?)",
  );
  const insertDevice = db.query(
    "INSERT INTO devices (id, rp, email, kind, credentialId, publicKey, counter, name, addedAt, lastUsedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(rp, credentialId) DO NOTHING",
  );

  function consumeCode(hash: string) {
    db.query("DELETE FROM device_codes WHERE hash = ?").run(hash);
    enrollmentAttempts.delete(hash);
  }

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
    if (!codeExpiry.get(rpId, hash, at, kind)) return null;
    const id = randomUUID();
    const { changes } = insertDevice.run(
      id,
      rpId,
      email,
      kind,
      credential.id,
      credential.publicKey,
      credential.counter,
      name,
      at,
      at,
    );
    if (!changes) return null;
    consumeCode(hash);
    event.run(at, "device.enrolled", id, rpId);
    return id;
  }

  return {
    rpId,
    issueCode: db.transaction((purpose?: DeviceKind) => {
      const at = now();
      db.query("DELETE FROM device_codes WHERE expiresAt <= ?").run(at);
      for (const [hash, attempt] of enrollmentAttempts) if (attempt.expiresAt <= at) enrollmentAttempts.delete(hash);
      const chars = Array.from(randomBytes(16), (byte) => ALPHABET[byte & 31]).join("");
      const expiresAt = at + CODE_MS;
      db.query("INSERT INTO device_codes (hash, rp, expiresAt, purpose) VALUES (?, ?, ?, ?)").run(
        digest(chars),
        rpId,
        expiresAt,
        purpose ?? null,
      );
      return { code: chars.match(/.{4}/g)!.join("-"), expiresAt };
    }),
    beginEnrollment(code: string, kind: DeviceKind = "web") {
      const normalized = code.toUpperCase().replace(/[\s-]/g, "");
      if (normalized.length !== 16) return null;
      const hash = digest(normalized);
      const record = codeExpiry.get(rpId, hash, now(), kind);
      if (!record) return null;
      const count = enrollmentAttempts.get(hash)?.count ?? 0;
      if (count >= ATTEMPTS_PER_CODE) return { limited: true } as const;
      enrollmentAttempts.set(hash, { count: count + 1, expiresAt: record.expiresAt });
      return { limited: false, hash, expiresAt: record.expiresAt } as const;
    },
    list(email?: string, currentId?: string) {
      const devices = db
        .query<
          {
            id: string;
            name: string;
            addedAt: number;
            lastUsedAt: number;
            email: string;
            kind: DeviceKind;
            lastRoute: DeviceRoute | null;
            lastRouteAt: number | null;
          },
          [string, string | null, string | null]
        >(
          `SELECT id, name, addedAt, lastUsedAt, email, kind, lastRoute, lastRouteAt FROM devices
           WHERE rp = ? AND removedAt IS NULL AND (? IS NULL OR email = ?) ORDER BY addedAt DESC, id`,
        )
        .all(rpId, email ?? null, email ?? null);
      return devices.map(({ email, kind, lastRoute, lastRouteAt, ...device }) => ({
        ...device,
        ...(lastRoute && lastRouteAt !== null ? { lastRoute, lastRouteAt } : {}),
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
      if (id) recordRoute.run("cloudflare", at, id, "cloudflare", at);
      return id && startSession(id, at).token;
    }).immediate,
    requestNative: db.transaction(
      (hash: string, email: string, name: string, publicKey: Uint8Array<ArrayBuffer>, route: DeviceRoute) => {
        const at = now();
        const code = codeExpiry.get(rpId, hash, at, "android");
        if (!code) return null;
        if (db.query("SELECT 1 FROM devices WHERE rp = ? AND credentialId = ?").get(rpId, digestPublicKey(publicKey)))
          return null;
        const requestId = randomUUID();
        const expiresAt = at + PAIRING_MS;
        const matchBytes = createHash("sha256").update(Buffer.from(hash, "hex")).update(publicKey).digest();
        const match = String(matchBytes.readUInt32BE() % 1_000_000).padStart(6, "0");
        db.query(
          "INSERT INTO pending_phones (requestId, email, name, route, match, expiresAt, codeMadeAt, publicKey) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ).run(requestId, email, name, route, match, expiresAt, code.expiresAt - CODE_MS, publicKey);
        consumeCode(hash);
        return { requestId, expiresAt, route };
      },
    ).immediate,
    requests() {
      return db
        .query<Pick<PendingPhone, "requestId" | "name" | "route" | "match" | "expiresAt" | "codeMadeAt">, [number]>(
          "SELECT requestId, name, route, match, expiresAt, codeMadeAt FROM pending_phones WHERE expiresAt > ? ORDER BY expiresAt, requestId",
        )
        .all(now());
    },
    pairingStatus(id: string, email: string | null) {
      const at = now();
      const request = pendingPhone.get(id, at);
      if (request && (email === null || request.email === email)) return "pending";
      if (
        db
          .query(
            "SELECT 1 FROM devices WHERE id = ? AND rp = ? AND kind = 'android' AND removedAt IS NULL AND (? IS NULL OR email = ?)",
          )
          .get(id, rpId, email, email)
      )
        return "approved";
      const denial = deniedPhones.get(id);
      return denial && denial.expiresAt > at && (email === null || denial.email === email) ? "denied" : "expired";
    },
    cancelNative: db.transaction((id: string, email: string) => {
      const at = now();
      const request = pendingPhone.get(id, at);
      if (!request || request.email !== email) return false;
      db.query("DELETE FROM pending_phones WHERE requestId = ?").run(id);
      deniedPhones.set(id, { email, expiresAt: request.expiresAt + PAIRING_MS });
      return true;
    }).immediate,
    decideNative: db.transaction((id: string, approve: boolean) => {
      const at = now();
      const request = pendingPhone.get(id, at);
      if (!request) {
        if (!approve) return (deniedPhones.get(id)?.expiresAt ?? 0) > at;
        return (
          db
            .query("SELECT 1 FROM devices WHERE id = ? AND rp = ? AND kind = 'android' AND removedAt IS NULL")
            .get(id, rpId) !== null
        );
      }
      db.query("DELETE FROM pending_phones WHERE requestId = ?").run(id);
      if (!approve) {
        deniedPhones.set(id, { email: request.email, expiresAt: request.expiresAt + PAIRING_MS });
        return true;
      }
      const { email, name, publicKey } = request;
      const { changes } = insertDevice.run(
        id,
        rpId,
        email,
        "android",
        digestPublicKey(publicKey),
        publicKey,
        0,
        name,
        at,
        at,
      );
      if (changes) event.run(at, "device.enrolled", id, rpId);
      return changes > 0;
    }).immediate,
    nativeKey(id: string, email: string | null) {
      return (
        db
          .query<{ publicKey: Uint8Array<ArrayBuffer> }, [string, string, string | null, string | null]>(
            "SELECT publicKey FROM devices WHERE id = ? AND rp = ? AND (? IS NULL OR email = ?) AND kind = 'android' AND removedAt IS NULL",
          )
          .get(id, rpId, email, email)?.publicKey ?? null
      );
    },
    signInNative: db.transaction((id: string, route?: DeviceRoute) => {
      const at = now();
      db.query("DELETE FROM device_sessions WHERE deviceId = ?").run(id);
      updateLastUsed.run(at, id);
      if (route) recordRoute.run(route, at, id, route, at);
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
      (cookie: string, nativeToken: string | null, email: string | null, trackActivity = true, route?: DeviceRoute) => {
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
        const routeChanged =
          route && recordRoute.run(route, at, session.deviceId, route, at - DEVICE_ACTIVITY_MS).changes > 0;
        const activityChanged =
          (trackActivity && recordActivity.run(at, session.deviceId, at - DEVICE_ACTIVITY_MS).changes > 0) ||
          (trackActivity && routeChanged === true);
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
    close() {
      clearInterval(pendingTimer);
      db.close();
    },
  };
}

export type DeviceStore = ReturnType<typeof openDeviceStore>;
