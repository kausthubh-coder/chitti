import { homedir } from "node:os";
import { join } from "node:path";
import { TEAM } from "@chitti/core/protocol";
import type { Chitti } from "../../apps/server/src/app.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { scriptReadDenials } from "../../apps/server/src/harness/claude/scriptSandbox.logic.ts";
import { CodexHarness } from "../../apps/server/src/harness/codex/codexHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";
import { type FakeCard, type FakeLogin, fakeOp, fakeToken } from "../../apps/server/src/logins/fakeOp.ts";
import { onePassword } from "../../apps/server/src/logins/vault.ts";
import { currentMemory } from "../../apps/server/src/memory/botMemory.logic.ts";

export const savedCards = true;

export function openHarnesses(home: string, profile: string, report: (line: string) => void) {
  const denyRead = () =>
    scriptReadDenials({
      chittiHome: home,
      secretsDir: join(home, "secrets"),
      userHome: homedir(),
      loginFolders: [profile],
    });
  const codexHome = prepareCodexHome(join(home, "codex"), homedir(), undefined, denyRead);
  const claude = new ClaudeHarness(report, codexHome.cuaRepl, profile, denyRead);
  const quick = claude.quick.bind(claude);
  claude.quick = (request) => {
    sideCalls.count++;
    return quick(request);
  };
  return { codex: new CodexHarness(report, undefined, codexHome, denyRead), claude };
}

export const madeUpVault = (login: FakeLogin, card: FakeCard) =>
  onePassword(fakeToken(), fakeOp([login], ["agent"], [card]).command);

export const sideCalls = { count: 0 };
export const appOptions = (_home: string) => ({});

export function teach(chitti: Chitti, id: string, facts: string[]) {
  const at = Date.now();
  for (const text of facts)
    chitti.log.append({
      type: "memory.learned",
      scope: id,
      entry: { id: crypto.randomUUID().slice(0, 6), text, at, source: "he said" },
    });
}

export const savedFacts = (chitti: Chitti, id: string) =>
  [TEAM, id].flatMap((scope) => currentMemory(chitti.log.state(), scope).map((entry) => entry.text));

export const jobText = (job: string) => ({ job });
