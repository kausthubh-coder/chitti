import { totpNow } from "./fakeOp.ts";

export const MAILED_CODE = "482913";

export type SignInSite = { url: string; port: number; seen: string[]; stop: () => void };

const page = (title: string, body: string) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{font:16px system-ui;max-width:420px;margin:48px auto;padding:0 16px}input,button{display:block;font:inherit;margin:8px 0;padding:8px;width:100%}label{display:block;margin-top:12px}.robot{border:1px solid #999;border-radius:6px;padding:12px;display:flex;gap:8px;align-items:center}.robot input{width:auto;margin:0}</style>${body}`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );

const redirect = (to: string, cookie?: string) =>
  new Response(null, { status: 303, headers: { location: to, ...(cookie ? { "set-cookie": cookie } : {}) } });

function cookies(req: Request) {
  return Object.fromEntries(
    (req.headers.get("cookie") ?? "")
      .split(";")
      .map((part) => part.trim().split("="))
      .filter(([key]) => key)
      .map(([key, value]) => [key, decodeURIComponent(value ?? "")]),
  );
}

export function startSignInSite(options: {
  hostname?: string;
  port?: number;
  email: string;
  password: string;
  totp: string;
}): SignInSite {
  const seen: string[] = [];
  const emailPage = (base: string, error = "") =>
    page(
      "Sign in",
      `<h1>Sign in</h1>${error}<form method="post" action="${base}/login"><label>Email<input name="email" type="email" autocomplete="username"></label><button>Next</button></form>`,
    );
  const passwordPage = (base: string, email: string, error = "") =>
    page(
      "Password",
      `<h1>Enter your password</h1><p>${email}</p>${error}<form method="post" action="${base}/login/password"><label>Password<input name="password" type="password" autocomplete="current-password"></label>${
        base === "/captcha"
          ? '<label class="robot"><input type="checkbox" name="human" value="yes"> I\'m not a robot</label>'
          : ""
      }<button>Sign in</button></form>`,
    );
  const codePage = (base: string, sent: boolean, error = "") =>
    page(
      "Verify",
      `<h1>Two-step verification</h1>${
        sent ? "<p>We texted a code to •••-4282.</p>" : "<p>Enter the code from your authenticator app.</p>"
      }${error}<form method="post" action="${base}/login/code"><label>Code<input name="code" autocomplete="one-time-code" inputmode="numeric"></label><button>Verify</button></form>`,
    );
  const otherWayPage = (title: string, text: string, next: string) =>
    page(
      title,
      `<h1>${title}</h1><p>${options.email}</p><p>${text}</p><button onclick="location.href = '${next}'">Try another way</button>`,
    );
  const welcome = (email: string) =>
    page("Welcome", `<h1>Welcome, ${email}</h1><p>You are signed in to the test site.</p>`);
  const server = Bun.serve({
    hostname: options.hostname ?? "127.0.0.1",
    port: options.port ?? 0,
    async fetch(req) {
      const url = new URL(req.url);
      const base =
        ["/captcha", "/2fa", "/sms", "/mailed", "/passkey", "/phone"].find((prefix) =>
          url.pathname.startsWith(`${prefix}/`),
        ) ?? "";
      const path = url.pathname.slice(base.length) || "/";
      const jar = cookies(req);
      const post = req.method === "POST" ? await req.formData() : null;
      if (path === "/" || path === "/login") {
        if (!post) return emailPage(base);
        const email = String(post.get("email") ?? "");
        seen.push(`${base}/login email=${email === options.email ? "ok" : "wrong"}`);
        const next = ["/passkey", "/phone"].includes(base) ? "passkey" : "password";
        return redirect(`${base}/login/${next}`, `pending=${encodeURIComponent(email)}; Path=/`);
      }
      if (path === "/login/passkey")
        return otherWayPage("Use your passkey", "Your device will ask for it.", "password");
      if (path === "/login/phone") return otherWayPage("Check your phone", "Tap Yes on your phone.", "code");
      if (path === "/login/password") {
        const email = jar.pending ?? "";
        if (!post) return passwordPage(base, email);
        const right = email === options.email && post.get("password") === options.password;
        const human = base !== "/captcha" || post.get("human") === "yes";
        seen.push(`${base}/login/password password=${right ? "ok" : "wrong"} human=${human ? "yes" : "no"}`);
        if (!right) return passwordPage(base, email, "<p role=alert>Wrong password.</p>");
        if (!human) return passwordPage(base, email, "<p role=alert>Tick the box to show you're not a robot.</p>");
        if (base === "/phone") return redirect(`${base}/login/phone`);
        if (["/2fa", "/sms", "/mailed"].includes(base)) return redirect(`${base}/login/code`);
        return redirect(`${base}/welcome`, `session=${encodeURIComponent(email)}; Path=/`);
      }
      if (path === "/login/code") {
        if (!post) return codePage(base, base === "/sms");
        const code = String(post.get("code") ?? "");
        const right =
          (base === "/mailed" && code === MAILED_CODE) ||
          (["/2fa", "/phone"].includes(base) &&
            (code === totpNow(options.totp) || code === totpNow(options.totp, Date.now() - 30_000)));
        seen.push(`${base}/login/code code=${right ? "ok" : "wrong"}`);
        if (!right) return codePage(base, base === "/sms", "<p role=alert>Wrong code.</p>");
        return redirect(`${base}/welcome`, `session=${encodeURIComponent(jar.pending ?? "")}; Path=/`);
      }
      if (path === "/welcome") return jar.session ? welcome(jar.session) : redirect(`${base}/login`);
      if (path === "/framed")
        return page(
          "Framed",
          `<h1>Course site</h1><iframe src="${base}/login" title="Sign in" style="width:100%;height:360px;border:1px solid #ccc"></iframe>`,
        );
      if (path === "/script")
        return page(
          "Sign in",
          `<h1>Sign in</h1><div id="step"><input id="who" autocomplete="username"><button id="next">Next</button></div><script>
            document.getElementById("next").onclick = () => {
              const email = document.getElementById("who").value;
              document.cookie = "pending=" + encodeURIComponent(email) + "; Path=/";
              document.getElementById("step").innerHTML = '<input id="secret" type="password" autocomplete="current-password"><button id="go">Log in</button>';
              document.getElementById("go").onclick = async () => {
                const body = new URLSearchParams({ password: document.getElementById("secret").value });
                const res = await fetch("${base}/login/password", { method: "POST", body, redirect: "follow" });
                location.href = res.url;
              };
            };
          </script>`,
        );
      if (path === "/otp" || path === "/otp-echo" || path === "/otp-said") {
        const typed = String(post?.get("f7") ?? "");
        return page(
          "Verify",
          `<h1>Verify</h1><p id="said">${typed ? (path === "/otp-said" ? `${typed} is wrong.` : "Wrong code.") : "Enter it below."}</p><form method="post"><label>Code<input name="f7" value="${typed}"></label><button>Verify</button></form>${
            path === "/otp"
              ? '<script>document.forms[0].onsubmit = (event) => { event.preventDefault(); said.textContent = "Wrong code."; }</script>'
              : ""
          }`,
        );
      }
      if (path === "/embed")
        return page(
          "Course site",
          `<h1>Course site</h1><iframe src="${url.searchParams.get("src")}" title="Sign in" style="width:100%;height:420px;border:1px solid #ccc"></iframe>`,
        );
      if (path === "/plain") {
        if (!post)
          return page(
            "Member area",
            `<h1>Member area</h1><form><p>Member number</p><input name="f1"><p>Secret word</p><input name="f2" type="password"><button>Enter</button></form>`,
          );
        const right = post.get("f1") === options.email && post.get("f2") === options.password;
        seen.push(`/plain by post ${right ? "ok" : "wrong"}, query "${url.search}"`);
        return right ? welcome(options.email) : page("Member area", "<h1>Wrong</h1>");
      }
      return new Response("not found", { status: 404 });
    },
  });
  const host = options.hostname ?? "127.0.0.1";
  return {
    url: `http://${host}:${server.port}`,
    port: server.port ?? 0,
    seen,
    stop: () => server.stop(true),
  };
}

if (import.meta.main) {
  const site = startSignInSite({
    port: Number(process.env.SIGNIN_SITE_PORT ?? 0),
    email: process.env.SIGNIN_SITE_EMAIL ?? "test@chitti.test",
    password: process.env.SIGNIN_SITE_PASSWORD ?? "correct horse battery staple",
    totp: "JBSWY3DPEHPK3PXP",
  });
  console.log(`sign-in test site on ${site.url} (pid ${process.pid})`);
  setInterval(() => {
    while (site.seen.length) console.log(site.seen.shift());
  }, 500);
}
