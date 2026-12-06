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
