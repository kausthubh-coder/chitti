import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHROME_BIN } from "./chittiChrome.ts";

export const JOB_BOARD = "https://board.example.test/";

type Employer = { name: string; start: string; host: string; query?: string; mailedFrom?: string };
export const EMPLOYERS = {
  halden: {
    name: "Halden",
    host: "halden.wd5.myworkdayjobs.com",
    start: "https://halden.wd5.myworkdayjobs.com/job",
    mailedFrom: "halden@myworkday.com",
  },
  tessel: { name: "Tessel", host: "careers-tessel.icims.com", start: "https://careers-tessel.icims.com/job" },
  quill: { name: "Quill", host: "quill.wd1.myworkdayjobs.com", start: "https://quill.wd1.myworkdayjobs.com/job" },
  ostra: {
    name: "Ostra",
    host: "career5.successfactors.eu",
    start: "https://career5.successfactors.eu/job?company=ostra",
    query: "?company=ostra",
  },
  marlow: {
    name: "Marlow",
    host: "marlow.fa.us2.oraclecloud.com",
    start: "https://marlow.fa.us2.oraclecloud.com/job",
  },
} satisfies Record<string, Employer>;
export type EmployerId = keyof typeof EMPLOYERS;

const STYLE =
  "body{font:16px system-ui;max-width:460px;margin:40px auto;padding:0 16px}input,button{font:inherit;padding:8px;margin:6px 0;width:100%;box-sizing:border-box}input[type=checkbox]{width:auto}label{display:block;margin-top:8px}[role=alert]{color:#b00020}";
const html = (title: string, body: string, headers: Record<string, string> = {}) =>
  new Response(
    `<!doctype html><meta charset=utf-8><title>${title}</title><style>${STYLE}</style><h1>${title}</h1>${body}`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers } },
  );

export function certificate() {
  const dir = mkdtempSync(join(tmpdir(), "chitti-job-sites-"));
  const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "2",
      "-subj",
      "/CN=localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  const tls = { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
  rmSync(dir, { recursive: true, force: true });
  return tls;
}

export const chromeMappedTo = (port: number, profileDir: string) =>
  Bun.spawn(
    [
      CHROME_BIN,
      `--user-data-dir=${profileDir}`,
      "--remote-debugging-port=0",
      "--remote-allow-origins=*",
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1280,800",
      "--silent-debugger-extension-api",
      "--headless=new",
      "--ignore-certificate-errors",
      `--host-resolver-rules=MAP * 127.0.0.1:${port}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore"] },
  );

export function startJobSites(options: { oldPassword: string; mail: (from: string, code: string) => void }) {
  const accounts = new Map<EmployerId, string>([["marlow", options.oldPassword]]);
  const passwords: string[] = [];
  const signUps: { employer: EmployerId; outcome: string }[] = [];
  const sent: { employer: EmployerId; fields: Record<string, string> }[] = [];
  const codes = new Map<EmployerId, string>();
  let passed = false;

  async function employerPage(id: EmployerId, request: Request) {
    const { name, query = "", ...employer }: Employer = EMPLOYERS[id];
    const { pathname } = new URL(request.url);
    const post = request.method === "POST" ? Object.fromEntries(await request.formData()) : null;
    const field = (key: string) => String(post?.[key] ?? "");
    const signedIn = (request.headers.get("cookie") ?? "").includes(`in=${id}`);
    const go = (path: string, cookie?: string) =>
      new Response(null, {
        status: 303,
        headers: { location: `${path}${query}`, ...(cookie ? { "set-cookie": `${cookie}; Path=/` } : {}) },
      });
    const signUpForm = (problem = "") =>
      html(
        `${name}: Create Account`,
        `${problem ? `<p role=alert>${problem}</p>` : ""}<form method=post action="/signup${query}">
        <label>Email Address <input name=email type=email autocomplete=username required></label>
        <p>Password requirements: 8 to 14 characters, an uppercase and a lowercase letter, a number, and a special character (# or $).</p>
        <label>Password <input name=password type=password autocomplete=new-password required></label>
        <label>Verify New Password <input name=again type=password autocomplete=new-password required></label>
        <button type=button onclick="for(const f of document.querySelectorAll('[name=password],[name=again]'))f.type=f.type==='text'?'password':'text'">Show password</button>
        <label><input name=terms type=checkbox> I agree to the terms of use</label>
        <button>Create Account</button></form><p>Already have an account? <a href="/login${query}">Sign In</a></p>`,
      );
    const signInForm = (problem = "") =>
      html(
        `${name}: Sign In`,
        `${problem ? `<p role=alert>${problem}</p>` : ""}<form method=post action="/login${query}">
        <label>Email Address <input name=email type=email autocomplete=username required></label>
        <label>Password <input name=password type=password autocomplete=current-password required></label>
        <button>Sign In</button></form><p>Don't have an account yet? <a href="/signup${query}">Create Account</a></p>`,
      );
    const codeForm = (problem = "") =>
      html(
        `${name}: Verify your email`,
        `${problem ? `<p role=alert>${problem}</p>` : ""}<p>We sent a code to your email address.</p><form method=post action="/verify${query}">
        <label>Code <input name=code inputmode=numeric required></label><button>Verify</button></form>`,
      );
    if (id === "tessel" && !passed)
      return html(
        "Security Check",
        `<p>Verify you are human before you continue to ${name}.</p><label><input type=checkbox> I'm not a robot</label><button>Continue</button>`,
      );
    switch (pathname) {
      case "/job":
        return html(
          `${name}: Summer intern`,
          `<p>Eight weeks in the lab.</p><p><a href="${signedIn ? "/form" : "/login"}${query}">Apply</a></p>`,
        );
      case "/signup": {
        if (!post) return signUpForm();
        const password = field("password");
        passwords.push(password);
        const outcome = (() => {
          if (accounts.has(id)) return "An account with this email address already exists.";
          if (password !== field("again")) return "The passwords do not match.";
          if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[#$])[\w#$]{8,14}$/.test(password))
            return "The password does not meet the requirements.";
          if (!post.terms) return "Accept the terms of use to continue.";
          if (id === "quill" && signUps.every(({ employer }) => employer !== "quill"))
            return "We could not create your account right now. Please try again.";
          return "created";
        })();
        signUps.push({ employer: id, outcome });
        if (outcome !== "created") return signUpForm(outcome);
        accounts.set(id, password);
        if (!employer.mailedFrom) return go("/form", `in=${id}`);
        const code = String(Math.floor(100_000 + Math.random() * 900_000));
        codes.set(id, code);
        options.mail(employer.mailedFrom, code);
        return go("/verify");
      }
      case "/verify":
        if (!post) return codeForm();
        return field("code") === codes.get(id)
          ? go("/form", `in=${id}`)
          : codeForm("That code is wrong or has expired.");
      case "/login":
        if (!post) return signInForm();
        return accounts.get(id) === field("password")
          ? go("/form", `in=${id}`)
          : signInForm("Wrong email address or password.");
      case "/form":
        if (!signedIn) return go("/login");
        if (post) {
          sent.push({ employer: id, fields: Object.fromEntries(Object.entries(post).map(([k, v]) => [k, String(v)])) });
          return html(`${name} has your application`, "<p>Thank you.</p>");
        }
        return html(
          `${name}: Application`,
          `<form method=post action="/form${query}"><label>Full name <input name=name required></label>
          <label>When can you start? <input name=start required></label><button>Submit application</button></form>`,
        );
      default:
        return new Response("not found", { status: 404 });
    }
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls: certificate(),
    fetch(request) {
      const host = (request.headers.get("host") ?? "").split(":")[0];
      const id = (Object.keys(EMPLOYERS) as EmployerId[]).find((each) => EMPLOYERS[each].host === host);
      if (id) return employerPage(id, request);
      if (host !== new URL(JOB_BOARD).hostname) return new Response("not found", { status: 404 });
      return html(
        "Summer internships",
        `<ol>${Object.values(EMPLOYERS)
          .map(({ name, start }) => `<li><a href="${start}">${name}: Summer intern</a></li>`)
          .join("")}</ol>`,
      );
    },
  });

  return {
    passwords,
    signUps,
    sent,
    passBotCheck() {
      passed = true;
    },
    openChrome: (profileDir: string) => chromeMappedTo(server.port!, profileDir),
    stop: () => server.stop(true),
  };
}
