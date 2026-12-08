import { canUse } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import type { ChittiEvent, Command, EventBody, RunOrigin } from "@chitti/core/protocol";
import { UNANSWERED } from "../cards/cards.ts";
import { actionDigest, bindingOf, CHANGED, EXPIRED } from "../cards/execution.ts";
import { closeCard, postCard } from "../cards/ledger.ts";
import type { Executor } from "../connections/executor.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { githubTokenVault } from "../logins/vault.ts";
import { type createWebhooks, webhookPath } from "../signals/webhooks.ts";
import type { githubHooks } from "./githubHooks.ts";

type Webhooks = ReturnType<typeof createWebhooks>;
type Provisioning = Extract<EventBody, { type: "routine.webhook.provisioning" }>;

export function webhookRoutines(deps: {
  log: EventLog;
  webhooks: Webhooks;
  origin: string;
  publicIngress: boolean;
  tokens: ReturnType<typeof githubTokenVault>;
  github: ReturnType<typeof githubHooks>;
  executor: Executor | null;
  tell: (botId: string, text: string, origin: RunOrigin) => unknown;
  report?: (line: string) => void;
  newId: () => string;
}) {
  const { log, webhooks, origin, newId } = deps;
  const pending = new Set<string>();
  const removals = new Set<Promise<unknown>>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let closed = false;

  function remove(event: Extract<ChittiEvent, { type: "routine.removed" }>) {
    const hook = event.github;
    const key = `github-hook-remove:${event.seq}`;
    if (!hook || closed || log.receipt(key)) return;
    const attempt = deps.github
      .remove(hook)
      .catch(() => false)
      .then((done) => {
        if (closed) return;
        if (done) log.commit(key, () => []);
        else {
          deps.report?.("GitHub webhook removal will retry.");
          const timer = setTimeout(() => {
            timers.delete(timer);
            remove(event);
          }, 60_000);
          timers.add(timer);
        }
      });
    removals.add(attempt);
    void attempt.finally(() => removals.delete(attempt));
  }

  function resumeProvisioning(job: Provisioning, recorded: boolean, jobSeq?: number) {
    void provision(job, recorded, undefined, jobSeq).then((result) => {
      if (result) deps.tell(job.botId, result, { type: "card", cardId: job.approvalId });
    });
  }

  async function provision(job: Provisioning, recorded: boolean, signal?: AbortSignal, jobSeq?: number) {
    const { approvalId, botId } = job;
    const { routineId, webhookId, title, prompt, repo, account, events, url } = job.request;
    const target = { repo, account, events };
    const key = `github-hook-approval:${approvalId}`;
    const begin = `${key}:begun`;
    const sent = `${key}:sent`;
    const rechecked = `${key}:rechecked`;
    const conflict = `${key}:conflict`;
    const rejected = `${key}:rejected`;
    const recovering = !!log.receipt(begin);
    if (closed || pending.has(key) || log.receipt(key)) return;
    pending.add(key);
    let started = false;
    const approval = log.state().cards[approvalId];
    const binding = bindingOf(approval?.card);
    const allowed = () => {
      const bot = log.state().bots[botId];
      return (
        !!bot && (jobSeq === undefined || (bot.createdSeq ?? 0) < jobSeq) && canUse(bot.bot.apps, "github", account)
      );
    };
    const cancel = () => {
      if (!closed) log.commit(key, () => [{ type: "routine.removed", routineId }]);
    };
    const retry = () => {
      if (closed) return;
      deps.report?.("GitHub webhook setup will retry.");
      const timer = setTimeout(() => {
        timers.delete(timer);
        resumeProvisioning(job, true, jobSeq);
      }, 60_000);
      timers.add(timer);
      if (!recovering) return "GitHub webhook failed: GitHub did not confirm the request.";
    };
    const fail = (status: number) => {
      cancel();
      return `GitHub webhook failed: GitHub returned HTTP ${status}.`;
    };
    try {
      if (signal?.aborted) {
        cancel();
        return UNANSWERED;
      }
      if (!recovering) {
        if (binding) {
          if (binding.digest !== actionDigest({ tool: "github_webhook", request: job.request })) {
            cancel();
            return CHANGED;
          }
          if (
            approval?.status !== "answered" ||
            approval.close?.answer?.type !== "approve" ||
            binding.expiresAt <= Date.now()
          ) {
            cancel();
            return EXPIRED;
          }
        }
        if (!allowed()) {
          cancel();
          return "GitHub webhook failed: the bot no longer has this GitHub account.";
        }
        log.commit(begin, () => [
          ...(!recorded ? [job] : []),
          {
            type: "routine.added",
            routine: {
              id: routineId,
              botId,
              title,
              prompt,
              schedule: { kind: "webhook" },
              webhook: { id: webhookId, provider: "github", provisioning: target },
              createdAt: Date.now(),
              lastRunAt: null,
              enabled: true,
            },
          },
        ]);
      } else {
        const webhook = log.state().routines[routineId]?.webhook;
        if (webhook?.id === webhookId && webhook.provisioning === true)
          log.append({ type: "routine.webhook.set", routineId, webhook: { ...webhook, provisioning: target } });
      }
      signal?.addEventListener("abort", cancel, { once: true });
      let hookId: number | null = null;
      if (recovering) {
        hookId = await deps.github.find(target, url);
        if (closed) return;
        if (!hookId) {
          if (log.receipt(conflict)) return retry();
          if (log.receipt(rejected)) return fail(422);
          if (!log.receipt(rechecked)) {
            log.commit(rechecked, () => []);
            return retry();
          }
        }
      }
      if (!hookId && allowed() && log.state().routines[routineId]?.webhook?.id === webhookId) {
        const secret = await webhooks.secretFor(webhookId);
        if (closed) return;
        if (signal?.aborted) return UNANSWERED;
        const result = await deps.github.create(target, url, secret, () => {
          if (closed || !allowed() || log.state().routines[routineId]?.webhook?.id !== webhookId)
            throw new Error("GitHub webhook setup was cancelled.");
          signal?.throwIfAborted();
          if (binding && !log.receipt(sent) && binding.expiresAt <= Date.now()) throw new Error(EXPIRED);
          started = true;
          if (binding) log.commit(sent, () => []);
          signal?.removeEventListener("abort", cancel);
        });
        if (closed) return;
        if (result.ok) hookId = result.hookId;
        else if (result.status === 422) {
          const mayExist = recovering || result.conflict;
          log.commit(mayExist ? conflict : rejected, () => []);
          hookId = await deps.github.find(target, url);
          if (closed) return;
          if (!hookId) return mayExist ? retry() : fail(422);
        } else return fail(result.status);
      }
      if (!hookId) {
        cancel();
        return;
      }
      const github = { ...target, hookId };
      if (!allowed() || log.state().routines[routineId]?.webhook?.id !== webhookId) {
        log.commit(key, () => [{ type: "routine.removed", routineId, github }]);
        return;
      }
      log.commit(key, () => [
        { type: "routine.webhook.set", routineId, webhook: { id: webhookId, provider: "github", github } },
      ]);
      return "GitHub webhook added.";
    } catch (error) {
      if (signal?.aborted && !started) return UNANSWERED;
      if (error instanceof Error && error.message === EXPIRED) {
        cancel();
        return EXPIRED;
      }
      return retry();
    } finally {
      signal?.removeEventListener("abort", cancel);
      pending.delete(key);
    }
  }

  const unsubscribe = log.subscribe((event) => {
    if (event.type === "routine.removed") remove(event);
  });

  return {
    start() {
      const recorded = new Set<string>();
      for (const event of log.ofTypes(["routine.webhook.provisioning"], 0))
        if (event.type === "routine.webhook.provisioning") {
          const { seq: _seq, at: _at, ...job } = event;
          recorded.add(job.approvalId);
          resumeProvisioning(job, true, event.seq);
        }
      for (const card of Object.values(log.state().cards))
        if (
          !recorded.has(card.id) &&
          card.waiter.kind === "routine-webhook" &&
          !card.waiter.target &&
          card.close?.answer?.type === "approve" &&
          card.close.via !== "call" &&
          card.close.via !== "notification"
        )
          resumeProvisioning(
            {
              type: "routine.webhook.provisioning",
              approvalId: card.id,
              botId: card.botId,
              request: card.waiter.request,
            },
            false,
          );
      for (const event of log.ofTypes(["routine.removed"], 0)) if (event.type === "routine.removed") remove(event);
    },
    async prepare(command: Extract<Command, { type: "routine.add" }>) {
      const owner = log.state().bots[command.botId];
      if (!owner) return null;
      const { bot } = owner;
      const github = command.webhook?.provider === "github" ? command.webhook : undefined;
      let account: string | undefined;
      if (github && deps.publicIngress && origin.startsWith("https://")) {
        const names = github.account
          ? [github.account]
          : [
              "main",
              ...((await deps.executor?.connections().catch(() => [])) ?? [])
                .filter((connection) => /github/i.test(connection.integration))
                .map((connection) => connection.name),
            ];
        for (const name of new Set(names))
          if (canUse(bot.apps, "github", name) && (await deps.tokens.read(name).catch(() => null))) {
            account = name;
            break;
          }
      }
      const approvalId = newId();
      const events = [...new Set(github?.events)];
      const managed = github && account ? { repo: github.repo, account, events } : null;
      const routineId = newId();
      const webhookId = newId();
      const url = origin + webhookPath(webhookId);
      const title = command.title.trim();
      const prompt = command.prompt.trim();
      const waiter = managed
        ? {
            kind: "routine-webhook" as const,
            target: { botId: bot.id, createdSeq: owner.createdSeq },
            request: { routineId, webhookId, title, prompt, url, ...managed },
          }
        : undefined;
      return {
        approvalId,
        waiter,
        effect: { routineId, webhookId, botId: bot.id, title, prompt, url, provider: github ? "github" : "generic" },
        title: managed
          ? `Let ${botName(bot)} add a webhook to ${managed.repo} for ${events.join(", ")}?`
          : `Add a ${github ? "GitHub" : "generic"} webhook to ${botName(bot)}’s routine "${command.title}"?`,
        async apply(caller: string, signal: AbortSignal) {
          if (waiter)
            return (
              (await provision(
                { type: "routine.webhook.provisioning", approvalId, botId: bot.id, request: waiter.request },
                true,
                signal,
              )) ?? "GitHub webhook failed: setup was interrupted."
            );
          log.append({
            type: "routine.added",
            routine: {
              id: routineId,
              botId: bot.id,
              title,
              prompt,
              schedule: { kind: "webhook" },
              webhook: { id: webhookId, provider: github ? "github" : "generic" },
              createdAt: Date.now(),
              lastRunAt: null,
              enabled: true,
            },
          });
          postCard(log, caller, newId(), { type: "webhook-secret", routineId, webhookId, url }, { kind: "none" });
          return `Webhook URL: ${url}. Kausthubh can copy the signing secret from the chat card.`;
        },
      };
    },
    async claim(itemId: string) {
      const card = log.state().cards[itemId];
      if (card?.status !== "open" || card.card.type !== "webhook-secret") return null;
      const { routineId, webhookId } = card.card;
      if (log.state().routines[routineId]?.webhook?.id !== webhookId) return null;
      const secret = await webhooks.secretFor(webhookId);
      if (log.state().cards[itemId]?.status !== "open" || log.state().routines[routineId]?.webhook?.id !== webhookId)
        return null;
      const result = closeCard(log, itemId, {
        status: "answered",
        why: "answer",
        by: "you",
        via: "chitti",
        answer: { type: "dismissed" },
      });
      return result.closed ? secret : null;
    },
    async close() {
      closed = true;
      unsubscribe();
      for (const timer of timers) clearTimeout(timer);
      await Promise.all(removals);
    },
  };
}
