import type { GitHubHook } from "@chitti/core/protocol";
import { z } from "zod";
import type { githubTokenVault } from "../logins/vault.ts";

const hookResponse = z.object({ id: z.number().int().positive() });
const hookList = z.array(hookResponse.extend({ config: z.object({ url: z.string() }) }));

export function githubHooks(tokens: ReturnType<typeof githubTokenVault>, fetcher: typeof fetch = fetch) {
  async function request(account: string, path: string, init: RequestInit, beforeSend?: () => void) {
    const token = await tokens.read(account);
    if (!token) throw new Error("The GitHub account token is unavailable.");
    beforeSend?.();
    return fetcher(`https://api.github.com${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "x-github-api-version": "2022-11-28",
      },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  }

  return {
    async identity(token: string) {
      const response = await fetcher("https://api.github.com/user", {
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) return null;
      const parsed = z.object({ login: z.string() }).safeParse(await response.json());
      return parsed.success ? parsed.data.login : null;
    },
    async create(
      hook: Omit<GitHubHook, "hookId">,
      url: string,
      secret: string | null,
      recovering: boolean,
      beforeCreate?: () => void,
    ) {
      const path = `/repos/${hook.repo}/hooks`;
      if (recovering) {
        for (let page = 1; ; page++) {
          const response = await request(hook.account, `${path}?per_page=100&page=${page}`, {});
          if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}.`);
          const existing = hookList.parse(await response.json());
          const prior = existing.find((entry) => entry.config.url === url);
          if (prior) return { hookId: prior.id } as const;
          if (existing.length < 100) break;
        }
      }
      if (!secret) return { hookId: null } as const;
      const response = await request(
        hook.account,
        path,
        {
          method: "POST",
          body: JSON.stringify({
            name: "web",
            active: true,
            events: hook.events,
            config: { url, content_type: "json", secret, insecure_ssl: "0" },
          }),
        },
        beforeCreate,
      );
      if (response.status >= 500) throw new Error(`GitHub returned HTTP ${response.status}.`);
      if (!response.ok) return { error: `GitHub returned HTTP ${response.status}.` } as const;
      return { hookId: hookResponse.parse(await response.json()).id } as const;
    },
    async remove(hook: GitHubHook) {
      const response = await request(hook.account, `/repos/${hook.repo}/hooks/${hook.hookId}`, { method: "DELETE" });
      return response.ok || response.status === 404;
    },
  };
}
