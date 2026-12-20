import type { GitHubHook } from "@chitti/core/protocol";
import { z } from "zod";
import type { Accounts } from "../connections/accounts.ts";

const HookResponse = z.object({ id: z.number().int().positive() });
const HookList = z.array(HookResponse.extend({ config: z.object({ url: z.string() }) }));

export function githubHooks(accounts: Accounts | null) {
  function request(hook: Omit<GitHubHook, "hookId">, slug: string, args: object, beforeDispatch?: () => void) {
    if (!accounts) throw new Error("GitHub isn't connected.");
    const [owner, repo] = hook.repo.split("/");
    return accounts.call(`github/${hook.account}/${slug}`, { owner, repo, ...args }, undefined, beforeDispatch);
  }

  return {
    async find(hook: Omit<GitHubHook, "hookId">, url: string) {
      for (let page = 1; ; page++) {
        const result = await request(hook, "GITHUB_LIST_REPOSITORY_WEBHOOKS", { page, per_page: 100 });
        if (result.isError) throw new Error("GitHub couldn't list the repository hooks.");
        const data = result.structuredResult;
        const hooks = HookList.parse(data && typeof data === "object" && "data" in data ? data.data : data);
        const prior = hooks.find((entry) => entry.config.url === url);
        if (prior) return prior.id;
        if (hooks.length < 100) return null;
      }
    },
    async create(hook: Omit<GitHubHook, "hookId">, url: string, secret: string, beforeCreate: () => void) {
      const result = await request(
        hook,
        "GITHUB_CREATE_A_REPOSITORY_WEBHOOK",
        {
          name: "web",
          active: true,
          events: hook.events,
          config__url: url,
          config__secret: secret,
          config__content__type: "json",
          config__insecure__ssl: "0",
        },
        beforeCreate,
      );
      if (result.isError) {
        const status = result.providerError?.status;
        if (!status || status >= 500) throw new Error("GitHub didn't confirm webhook creation.");
        return { ok: false, status, conflict: result.providerError?.conflict ?? false } as const;
      }
      const data = result.structuredResult;
      const parsed = HookResponse.parse(data && typeof data === "object" && "data" in data ? data.data : data);
      return { ok: true, hookId: parsed.id } as const;
    },
    async remove(hook: GitHubHook) {
      const result = await request(hook, "GITHUB_DELETE_A_REPOSITORY_WEBHOOK", { hook_id: hook.hookId });
      return !result.isError || result.providerError?.status === 404;
    },
  };
}
