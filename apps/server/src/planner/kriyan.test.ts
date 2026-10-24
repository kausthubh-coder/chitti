import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCards } from "../cards/cards.ts";
import { openEventLog } from "../events/eventLog.ts";
import { kriyanAuth, kriyanMcp, NOT_CONNECTED } from "./kriyan.ts";
import { plannerTools } from "./plannerTools.ts";

function fakeOAuth() {
  const seen: Record<string, string>[] = [];
  let issued = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req): Promise<Response> {
      const url = new URL(req.url);
      const base: string = `http://127.0.0.1:${server.port}`;
      if (url.pathname === "/.well-known/oauth-protected-resource/mcp")
        return Response.json({ resource: `${base}/mcp`, authorization_servers: [`${base}/as`] });
      if (url.pathname === "/as/.well-known/oauth-authorization-server")
        return Response.json({
          authorization_endpoint: `${base}/as/authorize`,
          token_endpoint: `${base}/as/token`,
          registration_endpoint: `${base}/as/register`,
        });
      if (url.pathname === "/as/register") return Response.json({ client_id: "client-1" });
      if (url.pathname === "/as/token") {
        const form = Object.fromEntries(new URLSearchParams(await req.text()));
        seen.push(form);
        if (form.grant_type === "authorization_code" && form.code !== "good")
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        issued++;
        return Response.json({ access_token: `access-${issued}`, refresh_token: `refresh-${issued}`, expires_in: 1 });
      }
      return new Response("no", { status: 404 });
    },
  });
  return { server, seen, mcp: `http://127.0.0.1:${server.port}/mcp` };
}

test("connecting kriyan signs in once with PKCE, keeps the token private, and refreshes it when it runs out", async () => {
  const fake = fakeOAuth();
  const file = join(mkdtempSync(join(tmpdir(), "chitti-kriyan-")), "kriyan-oauth.json");
  const auth = kriyanAuth({ file, mcp: fake.mcp });
  expect(await auth.token()).toBeNull();
  expect(
    await kriyanMcp(auth.token, fake.mcp)
      .call("list_spaces")
      .catch((e: Error) => e.message),
  ).toBe(NOT_CONNECTED);

  const link = new URL(await auth.connectUrl("https://chitti.example/api/kriyan/callback"));
  expect(link.pathname).toBe("/as/authorize");
  expect(link.searchParams.get("client_id")).toBe("client-1");
  expect(link.searchParams.get("code_challenge_method")).toBe("S256");
  expect(link.searchParams.get("resource")).toBe(fake.mcp);
  const state = link.searchParams.get("state")!;

  expect(await auth.complete(state, "bad", null)).toBe("invalid_grant");
  expect(await auth.complete(state, "good", null)).toBe(
    "That sign-in link is old. Start again from the card in Chitti.",
  );
  const again = new URL(await auth.connectUrl("https://chitti.example/api/kriyan/callback"));
  expect(await auth.complete(again.searchParams.get("state"), "good", null)).toBeNull();
  expect(fake.seen.at(-1)).toMatchObject({
    grant_type: "authorization_code",
    code: "good",
    client_id: "client-1",
    redirect_uri: "https://chitti.example/api/kriyan/callback",
  });
  expect(fake.seen.at(-1)!.code_verifier!.length).toBeGreaterThan(40);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readFileSync(file, "utf8")).toContain("refresh-1");

  expect(await auth.token()).toBe("access-2");
  expect(fake.seen.at(-1)).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1" });
  fake.server.stop(true);
});

test("planner_connect shows a sign-in card that clears itself once kriyan is connected", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-kriyan-"));
  const log = openEventLog(join(dir, "events.sqlite"));
  let signedIn = false;
  const auth = { token: async () => (signedIn ? "access" : null) } as unknown as ReturnType<typeof kriyanAuth>;
  const cards = createCards(log, () => crypto.randomUUID(), 60_000, {
    leaving: async () => null,
    answer: (_bot, itemId, answer) => cards.deliver(itemId, answer),
    everyMs: 10,
  });
  const connect = plannerTools({
    kriyan: kriyanMcp(auth.token),
    auth,
    cards,
    log,
    linksFile: join(dir, "links.json"),
    newId: () => crypto.randomUUID(),
  }).find((t) => t.name === "planner_connect")!;
  const reply = connect.run({}, { botId: "school", signal: new AbortController().signal });
  await Bun.sleep(40);
  const card = log.since(0).find((e) => e.type === "item.added");
  expect(card).toMatchObject({
    item: { kind: "card", card: { type: "approval", title: "Connect kriyan so I can keep your planner in sync" } },
  });
  signedIn = true;
  expect(await reply).toBe("Connected to kriyan. Go on with the planner.");
});

test("a second run reuses the open connect card instead of posting another", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-kriyan-"));
  const log = openEventLog(join(dir, "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: {
      id: "school",
      color: "blue",
      blob: 0,
      about: "",
      task: "",
      apps: [],
      skills: [],
      prefers: null,
      createdAt: 0,
    },
  });
  let signedIn = false;
  const auth = { token: async () => (signedIn ? "access" : null) } as unknown as ReturnType<typeof kriyanAuth>;
  const cards = createCards(log, () => crypto.randomUUID(), 60_000, {
    leaving: async () => null,
    answer: (_bot, itemId, answer) => cards.deliver(itemId, answer),
    everyMs: 10,
  });
  const connect = plannerTools({
    kriyan: kriyanMcp(auth.token),
    auth,
    cards,
    log,
    linksFile: join(dir, "links.json"),
    newId: () => crypto.randomUUID(),
  }).find((t) => t.name === "planner_connect")!;
  const firstRun = new AbortController();
  const first = connect.run({}, { botId: "school", signal: firstRun.signal });
  await Bun.sleep(30);
  firstRun.abort();
  expect(await first).toBe("Kriyan still isn't connected. Skip the planner this time and say so in one line.");
  const second = connect.run({}, { botId: "school", signal: new AbortController().signal });
  await Bun.sleep(30);
  const cardsPosted = log.state().bots.school!.items.filter((i) => i.kind === "card");
  expect(cardsPosted).toHaveLength(1);
  expect(cardsPosted[0]!.kind === "card" && cardsPosted[0]!.answer).toBeNull();
  signedIn = true;
  expect(await second).toBe("Connected to kriyan. Go on with the planner.");
});
