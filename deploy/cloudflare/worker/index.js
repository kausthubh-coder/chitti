const ORIGIN = "https://chitti.kausthubh2007.workers.dev";
const DROP = ["x-chitti-public-origin", "x-chitti-client-ip", "cf-access-jwt-assertion"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const target = new URL("http://127.0.0.1:4870");
    target.pathname = url.pathname;
    target.search = url.search;
    const headers = new Headers(request.headers);
    for (const name of request.headers.keys())
      if (name.startsWith("tailscale-user-") || DROP.includes(name)) headers.delete(name);
    headers.set("x-chitti-public-origin", ORIGIN);
    headers.set("x-chitti-client-ip", request.headers.get("cf-connecting-ip") ?? "");
    headers.set("x-forwarded-proto", "https");
    const init = { method: request.method, headers, redirect: "manual" };
    if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;
    return env.CHITTI.fetch(new Request(target, init));
  },
};
