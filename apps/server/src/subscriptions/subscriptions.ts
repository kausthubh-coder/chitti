import { existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HarnessName, Subscription, SubscriptionAction, SubscriptionsView } from "@chitti/core/protocol";
import { subscriptionsOf } from "@chitti/core/subscriptions.logic";
import { readyAt } from "../bots/crew.logic.ts";
import type { Runner } from "../bots/runner.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { Harness, SignIn } from "../harness/harness.ts";

export type OpenHarness = (subscription: Subscription) => Harness;

const LOGIN_FILE: Record<HarnessName, string> = { claude: ".claude.json", codex: "auth.json" };
const OWN_LOGIN_FILE: Record<HarnessName, string> = { claude: ".claude.json", codex: ".codex/auth.json" };
const HARNESSES = ["claude", "codex"] as const;
const TITLE: Record<HarnessName, string> = { claude: "Claude", codex: "Codex" };

export type Subscriptions = ReturnType<typeof createSubscriptions>;

export function openHarnesses(log: EventLog, harnesses: Record<string, Harness>, open: OpenHarness | undefined) {
  if (!open) return;
  for (const subscription of subscriptionsOf(log.state())) harnesses[subscription.id] ??= open(subscription);
}

export function createSubscriptions(deps: {
  log: EventLog;
  home: string;
  userHome?: string;
  harnesses: Record<string, Harness>;
  open?: OpenHarness;
  runner: Pick<Runner, "access" | "using" | "refreshLimits">;
  changed: () => void;
  report?: (line: string) => void;
}) {
  const { log, harnesses, runner } = deps;
  const userHome = deps.userHome ?? homedir();
  const signIns = new Map<string, SignIn>();
  const created = join(deps.home, "logins");
  const list = () => subscriptionsOf(log.state());
  const ownFolder = (harness: HarnessName) => join(userHome, `.${harness}`);
  const everUsed = () => [
    ...list(),
    ...log
      .ofTypes(["subscriptions.changed"], 0)
      .flatMap((event) => (event.type === "subscriptions.changed" ? event.subscriptions : []))
      .reverse(),
    ...HARNESSES.map((harness) => ({ id: harness, harness, name: TITLE[harness], folder: null })),
  ];

  function hasLogin(harness: HarnessName, folder: string) {
    const file = join(folder, LOGIN_FILE[harness]);
    return existsSync(file) && !lstatSync(file).isSymbolicLink();
  }

  function freshId(harness: HarnessName) {
    const used = new Set(everUsed().map(({ id }) => id));
    for (let n = 2; ; n++) {
      const id = `${harness}-${n}`;
      if (!used.has(id) && !existsSync(join(created, id))) return id;
    }
  }

  function found(): { harness: HarnessName; folder: string }[] {
    const used = new Set(list().map(({ harness, folder }) => folder ?? ownFolder(harness)));
    const own = HARNESSES.filter((harness) => existsSync(join(userHome, OWN_LOGIN_FILE[harness]))).map((harness) => ({
      harness,
      folder: ownFolder(harness),
    }));
    const folders = [userHome, created].flatMap((parent) =>
      existsSync(parent)
        ? readdirSync(parent, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => ({ name: entry.name.replace(/^\./, ""), folder: join(parent, entry.name) }))
        : [],
    );
    const others = folders.flatMap(({ name, folder }) => {
      const harness = HARNESSES.find((kind) => name.startsWith(`${kind}-`));
      return harness && hasLogin(harness, folder) ? [{ harness, folder }] : [];
    });
    return [...own, ...others]
      .filter(({ folder }) => !used.has(folder))
      .sort((a, b) => a.folder.localeCompare(b.folder));
  }

  const save = (subscriptions: Subscription[]) => log.append({ type: "subscriptions.changed", subscriptions });

  async function view(): Promise<SubscriptionsView> {
    const now = Date.now();
    const subscriptions = await Promise.all(
      list().map(async ({ id, harness, name }) => {
        const account = (await harnesses[id]?.account()) ?? null;
        const { limits, ...access } = runner.access(id);
        const back = readyAt({ limits, ...access }, now);
        const signIn = signIns.get(id);
        return {
          id,
          harness,
          name,
          account: account?.name ?? null,
          plan: account?.plan ?? null,
          signedIn: account?.signedIn ?? null,
          windows: limits?.windows ?? [],
          backAt: back > now && Number.isFinite(back) ? back : null,
          ...(signIn ? { signIn: { url: signIn.url, ...(signIn.code ? { code: signIn.code } : {}) } } : {}),
        };
      }),
    );
    return { subscriptions, found: found() };
  }

  function add(harness: HarnessName, folder: string | undefined) {
    if (!deps.open) throw new Error("This Chitti can't add logins.");
    if (folder && !found().some((entry) => entry.harness === harness && entry.folder === folder))
      throw new Error("That folder has no login Chitti can use.");
    const saved = folder === ownFolder(harness) ? null : folder;
    const before =
      saved === undefined ? undefined : everUsed().find((login) => login.harness === harness && login.folder === saved);
    const id = before?.id ?? freshId(harness);
    const own = join(created, id);
    if (!folder) mkdirSync(own, { recursive: true, mode: 0o700 });
    const subscription: Subscription = before ?? {
      id,
      harness,
      name: `${TITLE[harness]} ${id.slice(harness.length + 1)}`,
      folder: saved ?? own,
    };
    harnesses[id] = deps.open(subscription);
    save([...list(), subscription]);
    return id;
  }

  async function signIn(id: string) {
    const harness = harnesses[id];
    if (!harness) throw new Error("That login is gone.");
    const started = await harness.signIn();
    signIns.set(id, started);
    const over = () => {
      if (signIns.get(id) !== started) return;
      signIns.delete(id);
      deps.changed();
    };
    started.done.then(
      async () => {
        await runner.refreshLimits();
        over();
      },
      (error: unknown) => {
        deps.report?.(`Sign-in for ${id} did not finish: ${error instanceof Error ? error.message : error}`);
        over();
      },
    );
  }

  async function act(action: SubscriptionAction) {
    const current = list();
    switch (action.type) {
      case "add":
        await (action.folder ? add(action.harness, action.folder) : signIn(add(action.harness, undefined)));
        if (action.folder) await runner.refreshLimits();
        break;
      case "rename":
        save(current.map((login) => (login.id === action.id ? { ...login, name: action.name } : login)));
        break;
      case "order": {
        const at = (id: string) => action.ids.indexOf(id);
        if (action.ids.length !== current.length || current.some(({ id }) => at(id) < 0))
          throw new Error("The logins changed. Try again.");
        save(current.toSorted((a, b) => at(a.id) - at(b.id)));
        break;
      }
      case "remove": {
        if (runner.using(action.id)) throw new Error("A bot is working on this login. Try again when it finishes.");
        if (current.length === 1) throw new Error("Bots need at least one login.");
        save(current.filter(({ id }) => id !== action.id));
        signIns.delete(action.id);
        await harnesses[action.id]?.close();
        delete harnesses[action.id];
        break;
      }
      case "sign-in":
        await signIn(action.id);
        break;
      case "code": {
        const waiting = signIns.get(action.id);
        if (!waiting) throw new Error("That sign-in ended. Start it again.");
        await waiting.finish(action.code);
        break;
      }
    }
    deps.changed();
    return view();
  }

  return { view, act };
}
