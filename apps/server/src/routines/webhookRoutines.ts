import { canUse } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import type { CardState, ChittiEvent, Command, EventBody } from "@chitti/core/protocol";
import { type Cards, UNANSWERED } from "../cards/cards.ts";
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
  approvalSignal: Cards["approvalSignal"];
  webhooks: Webhooks;
  origin: string;
  publicIngress: boolean;
  tokens: ReturnType<typeof githubTokenVault>;
  github: ReturnType<typeof githubHooks>;
  executor: Executor | null;
  tell: (botId: string, text: string) => unknown;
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

  function approved(card: CardState) {
    if (
      card.waiter.kind !== "routine-webhook" ||
      card.close?.answer?.type !== "approve" ||
      card.close.via === "call" ||
      card.close.via === "notification"
    )
      return;
    resumeProvisioning(
      {
        type: "routine.webhook.provisioning",
        approvalId: card.id,
        botId: card.botId,
        request: card.waiter.request,
      },
      false,
      deps.approvalSignal(card.botId),
    );
  }

  function resumeProvisioning(job: Provisioning, recorded: boolean, signal?: AbortSignal) {
    void provision(job, recorded, signal).then((result) => {
      if (result) deps.tell(job.botId, result);
    });
  }

  async function provision(job: Provisioning, recorded = false, signal?: AbortSignal) {
    const { approvalId, botId } = job;
    const { routineId, webhookId, title, prompt, repo, account, events, url } = job.request;
    const bot = log.state().bots[botId]?.bot;
    const key = `github-hook-approval:${approvalId}`;
    const begin = `${key}:begun`;
    const recovering = !!log.receipt(begin);
    if ((!bot && !recovering) || closed || pending.has(key) || log.receipt(key)) return;
    if (signal?.aborted) return UNANSWERED;
    pending.add(key);
    let started = false;
    const cancel = () => {
      if (!closed) log.commit(key, () => [{ type: "routine.removed", routineId }]);
    };
    try {
      const allowed = !!bot && canUse(bot.apps, "github", account);
      const cancelled = recovering && (!log.state().routines[routineId] || !allowed);
      if (!recovering && !allowed) throw new Error("The bot no longer has this GitHub account.");
      if (!recovering)
        log.commit(begin, () => [
          job,
          {
            type: "routine.added",
            routine: {
              id: routineId,
              botId,
              title,
              prompt,
              schedule: { kind: "webhook" },
              webhook: { id: webhookId, provider: "github", provisioning: true },
              createdAt: Date.now(),
              lastRunAt: null,
              enabled: true,
            },
          },
        ]);
      else if (!recorded) log.append(job);
      signal?.addEventListener("abort", cancel, { once: true });
      const target = { repo, account, events };
      const secret = cancelled ? null : await webhooks.secretFor(webhookId);
      if (closed) return;
      const result = await deps.github
        .create(target, url, secret, recovering, () => {
          signal?.throwIfAborted();
          started = true;
          signal?.removeEventListener("abort", cancel);
        })
        .catch(() => null);
      if (signal?.aborted && !started) {
        cancel();
        return UNANSWERED;
      }
      if (closed) return;
      if (!result) {
        deps.report?.("GitHub webhook setup will retry.");
        const timer = setTimeout(() => {
          timers.delete(timer);
          resumeProvisioning(job, true);
        }, 60_000);
        timers.add(timer);
        if (!recovering) return "GitHub webhook failed: GitHub did not confirm the request.";
        return;
      }
      if ("error" in result) {
        log.commit(key, () => [{ type: "routine.removed", routineId }]);
        return `GitHub webhook failed: ${result.error}`;
      }
      if (!result.hookId) {
        log.commit(key, () => (log.state().routines[routineId] ? [{ type: "routine.removed", routineId }] : []));
        return;
      }
      const github = { ...target, hookId: result.hookId };
      const routine = log.state().routines[routineId];
      if (cancelled || !routine || routine.webhook?.id !== webhookId) {
        log.commit(key, () => [{ type: "routine.removed", routineId, github }]);
        return;
      }
      log.commit(key, () => [
        { type: "routine.webhook.set", routineId, webhook: { id: webhookId, provider: "github", github } },
      ]);
      return "GitHub webhook added.";
    } catch {
      if (!closed) {
        if (signal?.aborted && !started) {
          cancel();
          return UNANSWERED;
        }
        log.commit(key, () => [{ type: "routine.removed", routineId }]);
        return "GitHub webhook failed: the account or webhook secret is unavailable.";
      }
    } finally {
      signal?.removeEventListener("abort", cancel);
      pending.delete(key);
    }
  }

  const unsubscribe = log.subscribe((event) => {
    if (event.type === "card.closed") {
      const card = log.state().cards[event.itemId];
      if (card) approved(card);
    }
    if (event.type === "routine.removed") remove(event);
  });

  return {
    start() {
      for (const event of log.ofTypes(["routine.webhook.provisioning"], 0))
        if (event.type === "routine.webhook.provisioning") {
          const { seq: _seq, at: _at, ...job } = event;
          resumeProvisioning(job, true);
        }
      for (const card of Object.values(log.state().cards)) approved(card);
      for (const event of log.ofTypes(["routine.removed"], 0)) if (event.type === "routine.removed") remove(event);
    },
    async prepare(command: Extract<Command, { type: "routine.add" }>) {
      const bot = log.state().bots[command.botId]?.bot;
      if (!bot) return null;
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
      return {
        approvalId,
        title: managed
          ? `Let ${botName(bot)} add a webhook to ${managed.repo} for ${events.join(", ")}?`
          : `Add a ${github ? "GitHub" : "generic"} webhook to ${botName(bot)}’s routine "${command.title}"?`,
        async apply(caller: string, signal: AbortSignal) {
          const routineId = newId();
          const webhookId = newId();
          const url = origin + webhookPath(webhookId);
          const title = command.title.trim();
          const prompt = command.prompt.trim();
          if (managed)
            return (
              (await provision(
                {
                  type: "routine.webhook.provisioning",
                  approvalId,
                  botId: bot.id,
                  request: { routineId, webhookId, title, prompt, url, ...managed },
                },
                false,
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
