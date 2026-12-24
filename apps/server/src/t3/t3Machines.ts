import type { T3Machine } from "@chitti/core/protocol";
import { theMachine } from "@chitti/core/t3Card.logic";
import { z } from "zod";
import { savedMachines } from "./savedMachines.ts";
import { environmentReply, type T3Api, t3Api } from "./t3Api.ts";
import { connectionHere, connectionTo, TOKEN_TTL } from "./t3Connection.ts";

export type Machine = { machine?: T3Machine; name: string; api: T3Api };

const LINKS_MS = 60_000;
const PAIR_MS = 15_000;
const SCOPES = ["orchestration:read", "orchestration:operate"];
const KINDS: Record<string, string> = {
  laptop: "laptop",
  desktop: "desktop",
  server: "server",
  "mac-mini": "Mac mini",
  "mac-studio": "Mac Studio",
};
const grant = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });

const nameOf = ({ platform, label }: z.infer<typeof environmentReply>) => KINDS[platform?.machine ?? ""] ?? label;

export function t3Machines(options: {
  dataDir: string;
  savedAt: string;
  issueToken: (scopes: string[], ttl: string) => Promise<string>;
}) {
  const saved = savedMachines(options.savedAt);
  const apis = new Map<string, T3Api>();
  const sign = (scopes: string[]) =>
    t3Api(connectionHere({ dataDir: options.dataDir, issueToken: () => options.issueToken(scopes, TOKEN_TTL) }));
  const here: Machine = { name: "Mac", api: sign(SCOPES) };
  let idHere: string | null = null;
  let linked: { list: T3Machine[]; until: number } = { list: saved.all(), until: 0 };

  const awayFrom = (name: string) =>
    `T3 Code on ${theMachine(name)} isn't answering. It may be asleep, or T3 Code is closed there.`;

  async function pair({ id, name }: T3Machine): Promise<void> {
    const paired = await sign([...SCOPES, "access:write"]).pairClient(id);
    if (paired.type === "unsupported")
      throw new Error(
        paired.reason === "unreachable"
          ? awayFrom(name)
          : `T3 Code doesn't let Chitti use ${theMachine(name)} (${paired.reason}). Its link in T3 Code's Connections settings needs full access.`,
      );
    for (const url of paired.urls) {
      const { origin, protocol, hostname } = new URL(url);
      if (protocol !== "https:" && hostname !== "127.0.0.1") continue;
      const signal = AbortSignal.timeout(PAIR_MS);
      const found = await fetch(`${origin}/.well-known/t3/environment`, { redirect: "error", signal })
        .then(async (response) => environmentReply.parse(await response.json()))
        .catch(() => null);
      if (found?.environmentId !== id) continue;
      const response = await fetch(`${origin}/oauth/token`, {
        method: "POST",
        redirect: "error",
        signal,
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          subject_token: paired.credential,
          subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap",
          requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
          scope: SCOPES.join(" "),
          client_label: "Chitti",
          client_device_type: "bot",
        }),
      });
      const given = grant.safeParse(await response.json().catch(() => null));
      if (!given.success) throw new Error(`T3 Code on ${theMachine(name)} didn't let Chitti sign in.`);
      const until = Date.now() + given.data.expires_in * 1000 - 60_000;
      return saved.save({ id, name: nameOf(found) }, { origin, token: given.data.access_token, until });
    }
    throw new Error(awayFrom(name));
  }

  function of(machine: T3Machine | undefined): Machine {
    if (!machine) return here;
    const { id } = machine;
    const now = (): T3Machine => saved.all().find((m) => m.id === id) ?? machine;
    let api = apis.get(id);
    if (!api) {
      api = t3Api(connectionTo({ id, away: () => awayFrom(now().name), saved, pair: () => pair(now()) }));
      apis.set(id, api);
    }
    return { machine: now(), name: now().name, api };
  }

  async function links(): Promise<T3Machine[]> {
    if (linked.until > Date.now()) return linked.list;
    const found = await here.api.links().catch(() => null);
    if (!found) return linked.list;
    saved.keepOnly(found.map((l) => l.environmentId));
    const list = found.map((l) => ({ id: l.environmentId, name: l.label }));
    const met = saved.all().map((m) => m.id);
    await Promise.all(list.filter((m) => !met.includes(m.id)).map((m) => pair(m).catch(() => {})));
    linked = { list, until: Date.now() + LINKS_MS };
    return list;
  }

  const all = async () => [here, ...(await links()).map(of)];

  return {
    here,
    of,
    all,
    async named(asked: string): Promise<Machine> {
      const wanted = asked
        .trim()
        .toLowerCase()
        .replace(/^(the|my|his) /, "");
      const machines = await all();
      if (["mac", "mac mini", "macmini"].includes(wanted)) return here;
      const found = machines.find((m) => m.machine && [m.name.toLowerCase(), m.machine.id].includes(wanted));
      if (found) return found;
      throw new Error(
        `T3 Code has no computer called ${asked}. It has ${machines.map((m) => theMachine(m.name)).join(", ")}.`,
      );
    },
    async idOf({ machine }: Machine): Promise<string> {
      if (machine) return machine.id;
      idHere ??= (await here.api.environment()).environmentId;
      return idHere;
    },
  };
}

export type T3Machines = ReturnType<typeof t3Machines>;
