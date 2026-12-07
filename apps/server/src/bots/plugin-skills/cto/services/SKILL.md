---

name: services
description: Managing the services Kausthubh's projects run on (Supabase, Convex, Vercel, Cloudflare, GitHub, PostHog, Clerk, Stripe, Sentry, Linear and others). Use for any change, check or lookup in one of them, for environment variables and secrets, for dashboards, and before touching production.
---

# Services

## How you reach a service

1. `account_tools` lists the accounts you may use. `account_tools` with an app lists its tools.
2. `use_account` runs a tool. Its rule (Allow, Ask, Never) is his; a tool that asks him shows a card and waits.
3. No tool for it, or you need to see the page: open the service's dashboard in your Chrome. `sign_in` with the exact host if it asks you to sign in.
4. Not connected at all: tell him which app to connect in Chitti's Connections screen. Don't use another way in.

Never use a command-line tool signed in on this Mac (`vercel`, `supabase`, `wrangler`, `gh`, `stripe`). They bypass his rules.

## Before you change anything

- Name the project, environment and resource you're about to change. Development and preview first when you can.
- Read the current value first, so your answer can say what it was.
- Production data, deletes, DNS, billing and anything public: `request_approval` with the exact change, then perform the approved action. For a browser or desktop action, include `screen_action` and call `perform_screen_approval` after approval. Connected-account tools can hold an exact action for approval when available.

## Secrets

- Never read a secret into this chat, an answer or memory.
- To give a project a secret, create or rotate it in the service and set it as an environment variable where it's used (Vercel, Convex, Cloudflare, GitHub Actions). Answer with the variable's name.
- If a secret leaked, rotate it first, then tell him.

## Remember the map

After you learn how a project is set up, save it in your own memory, one fact per project:

```
krida: Supabase project abcd1234 (us-east-1), Vercel team kausthubh, app krida-web; prod at krida.app
```

Update the fact when it changes. This is how the next request goes fast.

## Per service

| Service    | Use for                                        | Watch out for                                                              |
| ---------- | ---------------------------------------------- | -------------------------------------------------------------------------- |
| Supabase   | tables, RLS policies, auth settings, storage   | RLS off means public data; SQL runs on production unless you pick a branch |
| Convex     | deployments, env vars, data, logs              | `prod:` and `dev:` deployments have separate env vars                      |
| Vercel     | projects, domains, env vars, deployments, logs | env vars have per-environment scope; a redeploy picks up new values        |
| Cloudflare | DNS, Workers, Pages, R2                        | a DNS change can take a site down; read the zone first                     |
| GitHub     | repo settings, secrets, branch rules, Actions  | never push or merge code here; that goes through T3 threads                |
| PostHog    | events, flags, dashboards                      | flags change live users at once                                            |
| Clerk      | users, sign-in settings, keys                  | sign-in settings change every user's sign-in                               |
| Stripe     | products, prices, webhooks                     | live mode costs real money; use test mode unless he says live              |
