import { expect, test } from "bun:test";
import worker from "../deploy/cloudflare/worker/index.js";

test("the Worker forwards the method, path, body and WebSocket headers and overwrites ingress identity", async () => {
  const req = new Request("https://chitti.kausthubh2007.workers.dev//other.test/route?one=two", {
    method: "POST",
    headers: {
      "tailscale-user-login": "bogus",
      "tailscale-user-custom": "bogus",
      "x-chitti-public-origin": "https://wrong.example.test",
      "x-chitti-client-ip": "192.0.2.1",
      "cf-access-jwt-assertion": "bogus",
      "cf-connecting-ip": "192.0.2.2",
    },
    body: "{}",
  });
  const sent: Request[] = [];
  const env = {
    CHITTI: {
      async fetch(request: Request) {
        sent.push(request);
        return new Response(null, { status: 303, headers: { location: "/device-sign-in" } });
      },
    },
  };
  const response = await worker.fetch(req, env);
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/device-sign-in");
  const call = sent[0]!;
  expect(call.url).toBe("http://127.0.0.1:4870//other.test/route?one=two");
  expect(call.method).toBe("POST");
  expect(call.redirect).toBe("manual");
  expect(await call.text()).toBe("{}");
  expect(call.headers.get("x-chitti-public-origin")).toBe("https://chitti.kausthubh2007.workers.dev");
  expect(call.headers.get("x-chitti-client-ip")).toBe("192.0.2.2");
  expect(call.headers.get("x-forwarded-proto")).toBe("https");
  for (const header of ["tailscale-user-login", "tailscale-user-custom", "cf-access-jwt-assertion"])
    expect(call.headers.has(header)).toBe(false);

  await worker.fetch(
    new Request("https://chitti.kausthubh2007.workers.dev/ws", {
      headers: { connection: "Upgrade", upgrade: "websocket" },
    }),
    env,
  );
  expect(sent[1]!.method).toBe("GET");
  expect(sent[1]!.headers.get("upgrade")).toBe("websocket");
  expect(sent[1]!.headers.get("connection")).toBe("Upgrade");
});

test("the Worker says plainly that the Mac can't be reached, as a page for a person and an answer for the app", async () => {
  const env = {
    CHITTI: {
      async fetch(): Promise<Response> {
        throw new Error("ProxyError: connection_refused");
      },
    },
  };
  const ask = (headers: Record<string, string>) =>
    worker.fetch(new Request("https://chitti.kausthubh2007.workers.dev/ws", { headers }), env);
  const app = await ask({ upgrade: "websocket" });
  expect(app.status).toBe(503);
  expect(app.headers.get("x-chitti-mac")).toBe("unreachable");
  expect(await app.json()).toEqual({ error: "mac_unreachable" });
  const page = await ask({ "sec-fetch-mode": "navigate" });
  expect(page.status).toBe(503);
  expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(await page.text()).toContain("Your Mac is off or not answering");
});

test("a shared page is read-only, carries no sign-in, and says nothing about the Mac when it is off", async () => {
  const sent: Request[] = [];
  const shared = (init: RequestInit) => new Request("https://chitti.kausthubh2007.workers.dev/p/abc", init);
  const on = {
    CHITTI: {
      async fetch(request: Request) {
        sent.push(request);
        return new Response("copy");
      },
    },
  };
  const signedIn = { cookie: "a=b", authorization: "Bearer x", "x-chitti-device": "token" };
  expect(await (await worker.fetch(shared({ headers: signedIn }), on)).text()).toBe("copy");
  for (const header of Object.keys(signedIn)) expect(sent[0]!.headers.has(header)).toBe(false);
  expect((await worker.fetch(shared({ method: "POST", body: "{}" }), on)).status).toBe(405);
  expect(sent).toHaveLength(1);
  const off = {
    CHITTI: {
      async fetch(): Promise<Response> {
        throw new Error("ProxyError: connection_refused");
      },
    },
  };
  const page = await worker.fetch(shared({}), off);
  expect(page.status).toBe(503);
  expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(await page.text()).not.toContain("Mac");
});
