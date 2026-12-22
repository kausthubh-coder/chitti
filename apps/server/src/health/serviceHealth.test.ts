import { expect, onTestFinished, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { accessCommand, botAccess } from "@chitti/core/botAccess.logic";
import { appRuleCommand } from "@chitti/core/rules.logic";
import { hisAnswer } from "../cards/approvedCalls.fixture.ts";
import { boot, botId, waitFor } from "../commands/approvalReview.fixture.ts";

async function fixture() {
  const app = boot();
  onTestFinished(() => app.close());
  const hits: string[] = [];
  const release = Promise.withResolvers<void>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      hits.push(path);
      if (req.method !== "GET" || req.headers.has("authorization") || req.headers.has("cookie"))
        return new Response(null, { status: 400 });
      if (path === "/wait") await release.promise;
      if (path === "/move") return Response.redirect(new URL("/elsewhere", req.url));
      return new Response("private response", { status: path === "/down" ? 503 : 200 });
    },
  });
  onTestFinished(async () => {
    release.resolve();
    await server.stop(true);
  });
  const url = server.url.origin;
  const configure = (data: unknown) => writeFileSync(join(app.home, "health.json"), JSON.stringify(data));
  const check = async (args = {}) => {
    const { result } = await app.mcp("tools/call", { name: "service_health", arguments: args });
    return (await hisAnswer(app.chitti.log, result.content[0].text)).text;
  };
  const toggle = async () => {
    const state = app.chitti.log.state();
    const row = botAccess(state, state.bots[botId]!.bot, null)
      .flatMap((group) => group.rows)
      .find((row) => row.key === "plugin.health")!;
    expect((await app.command(accessCommand(botId, row)!)).ok).toBe(true);
  };
  const rule = (says: "asks" | "never" | "does") => {
    const command = appRuleCommand(app.chitti.log.state().rules, "plugin.health", "read", says);
    if (!command) throw new Error("That is already the rule.");
    return app.command(command);
  };
  await app.command({ type: "bot.create", id: botId, job: "Checks server health", apps: [] });
  await app.command({ type: "plugin.set", plugin: "health", on: true });
  return { ...app, configure, check, toggle, rule, url, hits, release };
}

test("a bot needs Service health access and gets only named HTTP outcomes, without following redirects", async () => {
  const { chitti, configure, check, toggle, rule, url, hits, command, mcp } = await fixture();
  configure({ api: `${url}/ok`, worker: `${url}/down`, moved: `${url}/move` });
  const listed = async () =>
    (await mcp("tools/list", {})).result.tools.some((t: { name: string }) => t.name === "service_health");
  expect(await listed()).toBe(false);
  expect(await check()).toBe("No tool named service_health.");
  await toggle();
  expect(await listed()).toBe(true);
  expect(chitti.botSkills(botId)).toContain("service-health");
  expect(await check({ service: "api" })).toBe("api: healthy (HTTP 200)");
  expect(hits).toEqual(["/ok"]);
  expect(await check()).toBe("api: healthy (HTTP 200)\nworker: unhealthy (HTTP 503)\nmoved: unhealthy (HTTP 302)");
  expect(await check({ service: url })).toContain("Bad arguments");
  expect(await check({ url })).toContain("Bad arguments");
  expect(await check({ service: "missing" })).toBe("That service is not configured.");
  await rule("asks");
  const pending = check({ service: "api" });
  await waitFor(() => Object.keys(chitti.log.state().cards).length === 1);
  const card = Object.values(chitti.log.state().cards)[0]!;
  expect(card.card).toMatchObject({ type: "approval", rows: [["Service", "api"]] });
  expect(hits).toHaveLength(4);
  await command({ type: "card.answer", botId, itemId: card.id, answer: { type: "approve" } });
  expect(await pending).toBe("api: healthy (HTTP 200)");
  await rule("never");
  expect(await check()).toContain('Kausthubh has a rule: "No bot can check service health".');
  await command({ type: "plugin.set", plugin: "health", on: false });
  expect(await listed()).toBe(false);
  await toggle();
  expect(chitti.botSkills(botId)).not.toContain("service-health");
  expect(hits.sort()).toEqual(["/down", "/move", "/ok", "/ok", "/ok"]);
});

test("a changed catalog invalidates an approval and a tighter rule withholds an in-flight read", async () => {
  const { chitti, configure, check, toggle, rule, url, hits, release, command } = await fixture();
  await toggle();
  configure({ api: `${url}/ok` });
  await rule("asks");
  const pending = check();
  await waitFor(() => Object.keys(chitti.log.state().cards).length === 1);
  const itemId = Object.keys(chitti.log.state().cards)[0]!;
  expect(JSON.stringify(chitti.log.state().cards)).not.toContain(url);
  configure({ api: `${url}/wait` });
  await command({ type: "card.answer", botId, itemId, answer: { type: "approve" } });
  expect(await pending).toBe("The details changed after approval.");
  expect(hits).toEqual([]);
  await rule("does");
  const reading = check();
  await waitFor(() => hits.length === 1);
  await rule("asks");
  release.resolve();
  expect(await reading).toBe("Access changed during the read. The result was withheld.");
});

test("missing or unsafe configuration fails closed and a stalled service times out independently", async () => {
  const { configure, check, toggle, url, hits } = await fixture();
  await toggle();
  const missing = await check();
  expect(missing).toContain("check health.json");
  configure({ ["Mixed0".repeat(8)]: `${url}/ok` });
  expect(await check()).toBe(missing);
  for (const bad of [`${url}/ok?key=private`, url.replace("://", "://user@"), "file:///private", `${url}/#fragment`]) {
    configure({ api: `${url}/ok`, invalid: bad });
    expect(await check()).toBe(missing);
  }
  expect(hits).toEqual([]);
  configure({ stalled: `${url}/wait`, api: `${url}/ok` });
  expect(await check()).toBe("stalled: timed out\napi: healthy (HTTP 200)");
}, 10000);
