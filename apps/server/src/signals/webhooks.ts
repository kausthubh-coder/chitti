import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { looksSecret, SECRET_HIDDEN } from "@chitti/core/phone.logic";
import type { Signal, WebhookProvider } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import type { KeySource } from "../logins/passkeys.ts";
import type { Signals } from "./signals.ts";

export const WEBHOOK_PATH = /^\/webhooks\/([^/]+)$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const webhookPath = (id: string) => `/webhooks/${id}`;
export const WEBHOOK_BODY_MAX = 256 * 1024;
const PER_MINUTE = 30;
const TIMESTAMP_WINDOW_SECONDS = 300;
const noStore = { "cache-control": "no-store" };
const refused = () => new Response("Webhook refused", { status: 403, headers: noStore });
const accepted = () => new Response(null, { status: 202, headers: noStore });
const hash = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

async function readBody(req: Request) {
  if (!req.body || Number(req.headers.get("content-length")) > WEBHOOK_BODY_MAX) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > WEBHOOK_BODY_MAX) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function urlOf(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.origin + url.pathname : "";
  } catch {
    return "";
  }
}

function summary(payload: Record<string, unknown>, event: string, secret: string) {
  const repo = object(payload.repository);
  const pr = object(payload.pull_request);
  const commit = object(payload.head_commit);
  const github = event !== "";
  const author = object(pr.user).login ?? object(payload.sender).login ?? object(commit.author).name;
  const title = github ? (pr.title ?? commit.message) : payload.title;
  const field = (value: unknown, max: number) => {
    if (typeof value !== "string") return "";
    if (value.includes(secret) || looksSecret(value)) return SECRET_HIDDEN;
    return value.replace(/\s+/g, " ").trim().slice(0, max);
  };
  const fields = [
    field(github ? repo.full_name : payload.repo, 52),
    field(github ? (object(pr.head).ref ?? payload.ref) : payload.branch, 52),
    field(github ? author : payload.author, 32),
    field(urlOf(github ? (pr.html_url ?? payload.compare ?? repo.html_url) : payload.url), 125),
  ];
  return {
    title: [event || field(payload.event, 40) || "Webhook", field(title, 140)].filter(Boolean).join(" · "),
    snippet: fields
      .map((value, i) => (value ? `${["Repo", "Branch", "Author", "URL"][i]}: ${value}` : ""))
      .filter(Boolean)
      .join(" · "),
  };
}

export function createWebhooks(log: EventLog, signals: Signals, key?: KeySource) {
  const localKey = randomBytes(32);
  let vaultKey: Promise<Buffer> | undefined;
  const getKey = () =>
    (vaultKey ??= key!().catch((error: unknown) => {
      vaultKey = undefined;
      throw error;
    }));
  const secretFor = async (id: string, known = true) =>
    createHmac("sha256", key && known ? await getKey() : localKey)
      .update(`chitti-routine-webhook:${id}`)
      .digest("hex");

  return {
    async setup(routineId: string, provider: WebhookProvider, origin: string) {
      if (!log.state().routines[routineId]) return null;
      const id = randomUUID();
      const secret = await secretFor(id);
      if (!log.state().routines[routineId]) return null;
      log.append({ type: "routine.webhook.set", routineId, webhook: { id, provider } });
      return { url: origin + webhookPath(id), secret };
    },
    async deliver(req: Request, id: string) {
      if (!uuid.test(id)) return refused();
      const routine = Object.values(log.state().routines).find((r) => r.webhook?.id === id);
      const provider = routine?.webhook?.provider ?? (req.headers.has("x-hub-signature-256") ? "github" : "generic");
      const github = provider === "github";
      const signature = req.headers.get(github ? "x-hub-signature-256" : "x-chitti-signature-256");
      if (!signature || !/^sha256=[a-fA-F0-9]{64}$/.test(signature)) return refused();
      const body = await readBody(req);
      if (!body) return refused();
      const timestamp = github ? "" : (req.headers.get("x-chitti-timestamp") ?? "");
      const delivery = github ? (req.headers.get("x-github-delivery") ?? "").toLowerCase() : "";
      if (github ? !uuid.test(delivery) : !/^\d{10}$/.test(timestamp)) return refused();

      const secret = await secretFor(id, Boolean(routine)).catch(() => null);
      if (!secret) return refused();
      const hmac = createHmac("sha256", secret);
      if (!github) hmac.update(`${timestamp}.`);
      const expected = hmac.update(body).digest();
      const valid = timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
      if (!valid || !routine || log.state().routines[routine.id]?.webhook?.id !== id) return refused();

      const now = Date.now();
      if (!github && Math.abs(Math.floor(now / 1000) - Number(timestamp)) > TIMESTAMP_WINDOW_SECONDS) return refused();
      const bodyHash = hash(expected);
      const deliveryHash = github ? hash(delivery) : bodyHash;
      if (log.webhookSeen(id, deliveryHash, bodyHash)) return refused();
      if (log.webhookCount(routine.id, now - 60_000) >= PER_MINUTE)
        return new Response("Too many deliveries", { status: 429, headers: { ...noStore, "retry-after": "60" } });

      const event = github ? (req.headers.get("x-github-event") ?? "") : "";
      if (github && !["push", "pull_request", "ping"].includes(event)) return refused();
      let payload: unknown;
      try {
        payload = JSON.parse(body.toString("utf8"));
      } catch {
        return refused();
      }
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return refused();
      const fields = object(payload);
      if (event === "push" && typeof fields.ref !== "string") return refused();
      if (event === "pull_request" && typeof object(fields.pull_request).title !== "string") return refused();
      const receipt = {
        type: "webhook.received",
        routineId: routine.id,
        webhookId: id,
        deliveryHash,
        bodyHash,
      } as const;
      if (event === "ping") log.append(receipt);
      else {
        const signal: Signal = {
          source: "webhook",
          id: `webhook:${id}:${github ? delivery : bodyHash}`,
          routineId: routine.id,
          webhookId: id,
          ...summary(fields, event, secret),
          at: now,
        };
        signals.receive(signal, receipt);
      }
      return accepted();
    },
  };
}
