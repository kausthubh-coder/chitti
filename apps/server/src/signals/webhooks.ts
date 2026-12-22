import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { GitHubLogin, GitHubRepo, PullRequestAction, type Signal, type WebhookProvider } from "@chitti/core/protocol";
import { githubWebhookTarget } from "@chitti/core/signals.logic";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import type { KeySource } from "../logins/encryptedFile.ts";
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

const positiveId = z.number().int().positive();
const gitObjectId = z.string().regex(/^[a-f0-9]{40}$/);
const gitHubDelivery = z.object({
  repository: z.object({ id: positiveId, full_name: GitHubRepo }),
  sender: z.object({ login: GitHubLogin }),
});
const pushDelivery = gitHubDelivery.extend({
  ref: z.string().regex(/^refs\/(?:heads|tags)\/.+$/),
  before: gitObjectId,
  after: gitObjectId,
  created: z.boolean(),
  deleted: z.boolean(),
  forced: z.boolean(),
  pusher: z.object({ name: z.string() }),
  commits: z.array(z.unknown()),
  pull_request: z.never().optional(),
  action: z.never().optional(),
  ref_type: z.never().optional(),
});
const pullDelivery = gitHubDelivery
  .extend({
    action: PullRequestAction,
    number: positiveId,
    pull_request: z.object({ id: positiveId, number: positiveId }),
    ref: z.never().optional(),
    before: z.never().optional(),
  })
  .refine((value) => value.number === value.pull_request.number);
const pingDelivery = z
  .object({ zen: z.string(), hook_id: positiveId, hook: z.object({ id: positiveId }) })
  .refine((value) => value.hook_id === value.hook.id);

function githubMetadata(event: string, payload: unknown): Extract<Signal, { source: "webhook" }>["github"] {
  if (event === "push") {
    const result = pushDelivery.safeParse(payload);
    if (result.success) return { repo: result.data.repository.full_name, event, sender: result.data.sender.login };
  }
  if (event === "pull_request") {
    const result = pullDelivery.safeParse(payload);
    if (result.success)
      return {
        repo: result.data.repository.full_name,
        event,
        sender: result.data.sender.login,
        action: result.data.action,
        number: result.data.number,
      };
  }
  return undefined;
}

export function createWebhooks(log: EventLog, signals: Signals, key: KeySource) {
  let vaultKey: Promise<Buffer> | undefined;
  const getKey = () =>
    (vaultKey ??= key().catch((error: unknown) => {
      vaultKey = undefined;
      throw error;
    }));
  const secretFor = async (id: string) =>
    createHmac("sha256", await getKey())
      .update(`chitti-routine-webhook:${id}`)
      .digest("hex");

  return {
    secretFor,
    async setup(routineId: string, provider: WebhookProvider, origin: string) {
      if (
        !log.state().routines[routineId] ||
        log.state().routines[routineId]?.webhook?.github ||
        log.state().routines[routineId]?.webhook?.provisioning
      )
        return null;
      const id = randomUUID();
      const secret = await secretFor(id);
      if (
        !log.state().routines[routineId] ||
        log.state().routines[routineId]?.webhook?.github ||
        log.state().routines[routineId]?.webhook?.provisioning
      )
        return null;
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

      const secret = await secretFor(id).catch(() => null);
      if (!secret) return refused();
      const hmac = createHmac("sha256", secret);
      if (!github) hmac.update(`${timestamp}.`);
      const expected = hmac.update(body).digest();
      const valid = timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
      const webhook = routine && log.state().routines[routine.id]?.webhook;
      if (!valid || !routine || webhook?.id !== id || webhook.provisioning === true) return refused();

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
      const metadata = githubMetadata(event, payload);
      if (github && (event === "ping" ? !pingDelivery.safeParse(payload).success : !metadata)) return refused();
      const managed = githubWebhookTarget(webhook);
      if (
        managed &&
        metadata &&
        (metadata.repo.toLowerCase() !== managed.repo.toLowerCase() || !managed.events.includes(metadata.event))
      )
        return refused();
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
          title: event || "Webhook",
          snippet: "",
          ...(metadata ? { github: metadata } : {}),
          at: now,
        };
        signals.receive(signal, receipt);
      }
      return accepted();
    },
  };
}
