const ORIGIN = "https://chitti.kausthubh2007.workers.dev";
const DROP = ["x-chitti-public-origin", "x-chitti-client-ip", "cf-access-jwt-assertion"];
const SHARED = "/p/";
const SIGNED_IN = ["cookie", "authorization", "x-chitti-device"];
const LATER_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Try again later</title><body style="font:17px/1.5 system-ui;display:grid;place-content:center;min-height:90vh;margin:0;padding:24px;text-align:center"><h1 style="font-size:22px;margin:0">This page can't be reached right now</h1><p style="margin:8px 0 0">Try again later.</p></body></html>`;
const MAC_OFF_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="10"><meta name="color-scheme" content="light dark"><title>Your Mac is off</title><body style="font:17px/1.5 system-ui;display:grid;place-content:center;min-height:90vh;margin:0;padding:24px;text-align:center"><h1 style="font-size:22px;margin:0 0 8px">Your Mac is off or not answering</h1><p style="margin:0">Wake it or turn it on. This page opens Chitti when it's back.</p></body></html>`;

function macUnreachable(request) {
  const shared = new URL(request.url).pathname.startsWith(SHARED);
  const page = shared || request.headers.get("sec-fetch-mode") === "navigate";
  return new Response(shared ? LATER_PAGE : page ? MAC_OFF_PAGE : JSON.stringify({ error: "mac_unreachable" }), {
    status: 503,
    headers: {
      "content-type": page ? "text/html; charset=utf-8" : "application/json",
      "cache-control": "no-store",
      "x-chitti-mac": "unreachable",
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const shared = url.pathname.startsWith(SHARED);
    if (shared && request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    const target = new URL("http://127.0.0.1:4870");
    target.pathname = url.pathname;
    target.search = url.search;
    const headers = new Headers(request.headers);
    for (const name of request.headers.keys())
      if (name.startsWith("tailscale-user-") || DROP.includes(name) || (shared && SIGNED_IN.includes(name)))
        headers.delete(name);
    headers.set("x-chitti-public-origin", ORIGIN);
    headers.set("x-chitti-client-ip", request.headers.get("cf-connecting-ip") ?? "");
    headers.set("x-forwarded-proto", "https");
    const init = { method: request.method, headers, redirect: "manual" };
    if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;
    try {
      return await env.CHITTI.fetch(new Request(target, init));
    } catch {
      return macUnreachable(request);
    }
  },
};
