import { CHANGED } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { PluginGate } from "../plugins/plugins.ts";
import { pullRequestOf } from "./t3.logic.ts";
import type { T3 } from "./t3.ts";

export async function askToMerge(
  { log, gate, t3 }: { log: EventLog; gate: PluginGate; t3: T3 },
  id: string,
  signal: AbortSignal,
): Promise<string> {
  const owner = log.state().t3Threads[id]?.botId;
  if (!owner) return "Chitti didn't start that thread.";
  const { thread: t } = await t3.show(id, 0);
  const pr = pullRequestOf(t);
  if (!pr) return "That thread has no pull request yet.";
  if (pr.state !== "open") return `PR #${pr.number} is already ${pr.state}.`;
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(pr.url))
    return "Open the pull request in its host to review and merge it.";
  const facts = await t3.pullRequest(pr);
  let checked = false;
  const payload = async () => {
    if (!checked) {
      checked = true;
      return { thread: id, pr, head: facts?.headOid, base: facts?.base, checks: facts?.checks };
    }
    const current = pullRequestOf((await t3.show(id, 0)).thread);
    const next = current && (await t3.pullRequest(current));
    return { thread: id, pr: current, head: next?.headOid, base: next?.base, checks: next?.checks };
  };
  return gate.perform(
    "t3",
    "send",
    owner,
    "t3_merge",
    facts
      ? {
          action: "merge",
          title: `Merge PR #${pr.number} into ${facts.base}?`,
          rows: [],
          about: { kind: "pr", pr: facts, thread: t.title },
          confirm: `Merge #${pr.number}`,
        }
      : {
          action: "merge",
          title: `Merge PR #${pr.number}?`,
          rows: [
            ["Thread", t.title],
            ["Pull request", pr.url],
          ],
          confirm: `Merge #${pr.number}`,
        },
    signal,
    payload,
    async () => {
      if (log.state().t3Threads[id]?.botId !== owner) throw new Error(CHANGED);
      if (!facts?.headOid) return "Chitti couldn't verify the pull request commit. Review and merge it in GitHub.";
      if (facts.checks.failed || facts.checks.pending)
        return "The pull request checks aren't green. Ask again once they pass.";
      if (!(await t3.merge(pr.url, facts.headOid))) throw new Error(CHANGED);
      const notified = await t3
        .send(
          owner,
          id,
          `Chitti merged PR #${pr.number} (${pr.url}) at commit ${facts.headOid}. Report the verified merge. Do not deploy, publish or push changes.`,
        )
        .then(
          () => true,
          () => false,
        );
      void t3.follow(id);
      return notified ? `Merged PR #${pr.number}.` : `Merged PR #${pr.number}. T3 Code did not accept the follow-up.`;
    },
  );
}
