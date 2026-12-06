import { canUse } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import type { CardState, ChittiEvent, GitHubWebhookRequest, Routine } from "@chitti/core/protocol";
import { closeCard, postCard } from "../cards/ledger.ts";
import type { Executor } from "../connections/executor.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { githubTokenVault } from "../logins/vault.ts";
import { type createWebhooks, webhookPath } from "../signals/webhooks.ts";
import type { githubHooks } from "./githubHooks.ts";

type Webhooks = ReturnType<typeof createWebhooks>;

export function webhookRoutines(deps: {
  log: EventLog;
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

  async function approved(card: CardState) {
    if (card.waiter.kind !== "routine-webhook" || card.close?.answer?.type !== "approve") return;
    const { botId } = card;
    const { routineId, webhookId, title, prompt, repo, account, events, url } = card.waiter.request;
    const bot = log.state().bots[botId]?.bot;
    const key = `github-hook-approval:${card.id}`;
    const begin = `${key}:begun`;
    const recovering = !!log.receipt(begin);
    if ((!bot && !recovering) || closed || pending.has(key) || log.receipt(key)) return;
    pending.add(key);
    try {
      const allowed = !!bot && canUse(bot.apps, "github", account);
      const cancelled = recovering && (!log.state().routines[routineId] || !allowed);
      if (!recovering && !allowed) throw new Error("The bot no longer has this GitHub account.");
      if (!recovering)
        log.commit(begin, () => [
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
      const target = { repo, account, events };
      const secret = cancelled ? null : await webhooks.secretFor(webhookId);
      if (closed) return;
      const result = await deps.github.create(target, url, secret, recovering).catch(() => null);
      if (closed) return;
      if (!result) {
        deps.report?.("GitHub webhook setup will retry.");
        const timer = setTimeout(() => {
          timers.delete(timer);
          void approved(card);
        }, 60_000);
        timers.add(timer);
        if (!recovering) deps.tell(botId, "GitHub webhook failed: GitHub did not confirm the request.");
        return;
      }
      if ("error" in result) {
        log.commit(key, () => [{ type: "routine.removed", routineId }]);
        deps.tell(botId, `GitHub webhook failed: ${result.error}`);
        return;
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
      deps.tell(botId, "GitHub webhook added.");
    } catch {
      if (!closed) {
        log.commit(key, () => [{ type: "routine.removed", routineId }]);
        deps.tell(botId, "GitHub webhook failed: the account or webhook secret is unavailable.");
      }
    } finally {
      pending.delete(key);
    }
  }

  const unsubscribe = log.subscribe((event) => {
    if (event.type === "card.closed") {
      const card = log.state().cards[event.itemId];
      if (card) void approved(card);
    }
    if (event.type === "routine.removed") remove(event);
  });

  return {
    start() {
      for (const card of Object.values(log.state().cards)) void approved(card);
      for (const event of log.ofTypes(["routine.removed"], 0)) if (event.type === "routine.removed") remove(event);
    },
    async add(routine: Routine, github?: GitHubWebhookRequest) {
      const bot = log.state().bots[routine.botId]?.bot;
      if (!bot) return "Webhook failed: the bot is gone.";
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
      const webhookId = newId();
      const url = origin + webhookPath(webhookId);
      if (github && account) {
        const events = [...new Set(github.events)];
        postCard(
          log,
          bot.id,
          newId(),
          {
            type: "approval",
            action: "other",
            title: `Let ${botName(bot)} add a webhook to ${github.repo} for ${events.join(", ")}?`,
            rows: [],
            confirm: "Add webhook",
            decline: "Don't add",
          },
          {
            kind: "routine-webhook",
            request: {
              routineId: routine.id,
              webhookId,
              title: routine.title,
              prompt: routine.prompt,
              url,
              repo: github.repo,
              account,
              events,
            },
          },
        );
        return "Waiting for Kausthubh to approve the GitHub webhook.";
      }
      log.append({
        type: "routine.added",
        routine: { ...routine, webhook: { id: webhookId, provider: github ? "github" : "generic" } },
      });
      postCard(
        log,
        bot.id,
        newId(),
        { type: "webhook-secret", routineId: routine.id, webhookId, url },
        { kind: "none" },
      );
      return `Webhook URL: ${url}. Kausthubh can copy the signing secret from the chat card.`;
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
