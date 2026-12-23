import { certificate, chromeMappedTo } from "./jobSiteFixture.ts";

export const GREENHOUSE = "job-boards.greenhouse.io";
export const ORACLE = "marlow.fa.ocs.oraclecloud.com";
export const QUILL = "careers.quillworks.example";
export const EMPLOYER = "careers.halden.example";
export const LISTINGS = "board.example.test";
export const GREENHOUSE_JOB = `https://${GREENHOUSE}/halden/jobs/4012`;
export const QUILL_STATUS = `https://${QUILL}/status`;
export const ORACLE_STATUS = `https://${ORACLE}/hcmUI/CandidateExperience/en/sites/CX/my-profile/status`;
export const TESSEL_JOB = `https://${ORACLE}/hcmUI/CandidateExperience/en/sites/TesselStudentCareers/job/77/apply/email`;
export const ORACLE_JOB = `https://${ORACLE}/hcmUI/CandidateExperience/en/sites/CX/job/1234/apply/email`;

type SiteName = "greenhouse" | "oracle" | "quill";
export type SentMail = { at: number; sender: string; subject: string; text: string };

const FOOTER = "© 2026 Greenhouse\n1210 West 1840th Street, 11th Floor, New York, NY 10011";
const STYLE =
  "body{font:16px system-ui;max-width:520px;margin:40px auto;padding:0 16px}input,button{font:inherit;padding:8px;margin:6px 0}label{display:block}.wide{width:100%;box-sizing:border-box}.boxes{display:flex;gap:6px;border:0;padding:0}.boxes input{width:40px;box-sizing:border-box;text-align:center}[role=alert]{color:#b00020}iframe{width:100%;height:700px;border:0}";

const BOXES = `
  function codeBoxes(place, count, label, name, changed) {
    let shown = Array(count).fill("");
    const draw = () => {
      const kept = shown;
      [...place.children].forEach((box, at) => {
        box.value = kept[at];
        box.oninput = () => {
          const next = [...kept];
          next[at] = box.value.slice(-1);
          if (box.value.length > 1) next[at] = "";
          place.children[at + 1]?.focus();
          setTimeout(() => { shown = next; draw(); changed(next.join("")); });
        };
      });
    };
    for (let at = 0; at < count; at++) {
      const box = document.createElement("input");
      box.type = "text";
      if (label) box.setAttribute("aria-label", label(at));
      box.id = name + at;
      if (name === "pin-code-") box.maxLength = 1;
      place.append(box);
    }
    draw();
  }`;

const page = (title: string, body: string) =>
  new Response(`<!doctype html><meta charset=utf-8><title>${title}</title><style>${STYLE}</style>${body}`, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });

const PLAIN = { "/pinewood/jobs/88": "Pinewood", "/tidewell/jobs/91": "Tidewell" } as Record<string, string>;
export const PLAIN_JOBS = Object.keys(PLAIN).map((path) => `https://${GREENHOUSE}${path}`);

const greenhousePage = (path: string) =>
  page(
    `Job Application for Summer Intern at ${PLAIN[path] ?? "Halden"}`,
    `<h1>Summer Intern</h1><p>${PLAIN[path] ?? "Halden"}. Eight weeks in the lab.</p><form>
    <label>Full name <input class=wide name=name></label><label>Email <input class=wide name=email type=email></label>
    <label>When can you start? <input class=wide name=start></label>
    <div id=ask hidden><p>A verification code was sent to your email. To submit your application, enter the 8-character code to confirm you're a human.</p>
    <label for=security-input-0>Security code</label><fieldset class=boxes id=boxes></fieldset></div>
    <p role=alert id=problem></p><button type=submit>Submit application</button></form>
    <script>${BOXES}
      let code = "";
      document.querySelector("form").onsubmit = async (event) => {
        event.preventDefault();
        const { name, email, start } = Object.fromEntries(new FormData(event.target));
        const answer = await (await fetch("/submit", { method: "POST", body: JSON.stringify({ name, email, start, code, page: location.pathname }) })).json();
        problem.textContent = answer.problem ?? "";
        if (answer.asks && ask.hidden) { ask.hidden = false; codeBoxes(boxes, 8, null, "security-input-", (value) => { code = value; }); }
        if (answer.sent) document.body.innerHTML = "<h1>Thank you for applying</h1><p>We have your application.</p>";
      };
    </script>`,
  );

const oraclePage = (status: boolean, named: boolean) =>
  page(
    !named ? "Apply" : status ? "My Applications - Marlow Careers" : "1234 Summer Intern - Marlow Careers",
    `<h1>${status ? "My applications" : "1234 Summer Intern"}</h1><div id=step><label>Email Address <input class=wide id=email type=email></label><button id=next>Next</button></div>
    <script>${BOXES}
      const send = async (path, body) => (await fetch(path, { method: "POST", body: JSON.stringify(body) })).json();
      const email = document.getElementById("email");
      document.getElementById("next").onclick = async () => {
        await send("/pin", { email: email.value });
        history.pushState(null, "", "pin");
        step.innerHTML = '<h2>Confirm Your Identity</h2><p>The verification code was sent to this email address: ' + email.value + '. When you get the code, type the code into the field to confirm your identity and complete your job application.</p><p>Verification Code</p><div class=boxes id=boxes></div><p role=alert id=problem></p><button id=go disabled>Submit</button> <button id=again>Send New Code</button>';
        document.getElementById("again").onclick = async () => { await send("/pin", { email: email.value }); problem.textContent = "A new code is on its way."; };
        const go = document.getElementById("go");
        let code = "";
        codeBoxes(boxes, 6, (at) => "Enter verification code digit " + (at + 1) + " of six.", "pin-code-", (value) => { code = value; go.disabled = value.length < 6; });
        go.onclick = async () => {
          const answer = await send("/check", { code });
          if (answer.problem) { problem.textContent = answer.problem; return; }
          if (answer.status) { step.innerHTML = "<h2>" + answer.status + "</h2>"; return; }
          step.innerHTML = '<h2>Application</h2><label>Full name <input class=wide id=name></label><label>When can you start? <input class=wide id=start></label><button id=apply>Submit application</button>';
          document.getElementById("apply").onclick = async () => {
            await send("/apply", { name: document.getElementById("name").value, start: start.value });
            step.innerHTML = "<h2>Thank you for your application</h2>";
          };
        };
      };
    </script>`,
  );

const quillPage = () =>
  page(
    "Application status",
    `<h1>Quillworks</h1><div id=step><label>Email <input class=wide id=email type=email></label><button id=next>Email me a code</button></div>
    <script>
      const send = async (path, body) => (await fetch(path, { method: "POST", body: JSON.stringify(body) })).json();
      const email = document.getElementById("email");
      document.getElementById("next").onclick = async () => {
        await send("/pin", { email: email.value });
        step.innerHTML = '<p>Enter the 6-digit code we sent to ' + email.value + '.</p><label>One-time code <input class=wide id=code inputmode=numeric maxlength=7 placeholder="000-000"></label><p role=alert id=problem></p><button id=go>See status</button>';
        const code = document.getElementById("code");
        code.oninput = () => {
          const digits = code.value.replace(/[^0-9]/g, "").slice(0, 6);
          code.value = digits.length > 3 ? digits.slice(0, 3) + "-" + digits.slice(3) : digits;
        };
        document.getElementById("go").onclick = async () => {
          const answer = await send("/check", { code: code.value });
          if (answer.problem) problem.textContent = answer.problem;
          else step.innerHTML = "<h2>" + answer.status + "</h2>";
        };
      };
    </script>`,
  );

export function startCodeSites(options: {
  mail: (mail: SentMail) => void;
  mailLateMs?: (site: SiteName) => number;
  firstCodeAgeMs?: (site: SiteName) => number;
}) {
  const codes: string[] = [];
  const tried: { site: SiteName; ok: boolean }[] = [];
  const sent: { site: SiteName; name: string; start: string; employer?: string; at?: number }[] = [];
  let greenhouseCode = "";
  let oracleCode = "";
  const mailed = new Map<SiteName, number>();
  const ageOf = (site: SiteName) => {
    const before = mailed.get(site) ?? 0;
    mailed.set(site, before + 1);
    return before ? 0 : (options.firstCodeAgeMs?.(site) ?? 0);
  };
  let quillCode = "";
  const mail = (site: SiteName, sender: string, subject: string, text: string, ageMs = 0) =>
    setTimeout(() => options.mail({ at: Date.now() - ageMs, sender, subject, text }), options.mailLateMs?.(site) ?? 0);
  const keep = (code: string) => {
    codes.push(code);
    return code;
  };
  const letters = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const pick = (from: string, count: number) =>
    Array.from({ length: count }, () => from[Math.floor(Math.random() * from.length)]).join("");

  async function greenhouse(path: string, body: Record<string, string>) {
    if (path !== "/submit") return greenhousePage(path);
    if (!body.name || !body.start) return Response.json({ problem: "Fill in every field." });
    const plain = PLAIN[body.page ?? ""];
    if (plain) {
      sent.push({ site: "greenhouse", name: body.name, start: body.start, employer: plain, at: Date.now() });
      return Response.json({ sent: true });
    }
    if (body.code) {
      const ok = body.code === greenhouseCode;
      tried.push({ site: "greenhouse", ok });
      if (!ok) return Response.json({ problem: "That security code is wrong." });
      greenhouseCode = "";
      sent.push({ site: "greenhouse", name: body.name, start: body.start, employer: "Halden", at: Date.now() });
      return Response.json({ sent: true });
    }
    const ageMs = ageOf("greenhouse");
    greenhouseCode = keep(pick(letters, 8));
    mail(
      "greenhouse",
      "Greenhouse <no-reply@us.greenhouse-mail.io>",
      "Security code for your application to Halden",
      `Hi Rowan,\n\nCopy and paste this code into the security code field on your application:\n\n${greenhouseCode}\n\nAfter you enter the code, resubmit your application.\n\n${FOOTER}`,
      ageMs,
    );
    if (ageMs) greenhouseCode = "";
    return Response.json({ asks: true });
  }

  async function quill(path: string, body: Record<string, string>) {
    if (path === "/pin") {
      quillCode = keep(`${1 + Math.floor(Math.random() * 9)}${pick("0123456789", 5)}`);
      mail(
        "quill",
        "Quillworks <no-reply@candidate-mail.example>",
        `Your code for ${QUILL}`,
        `Hi Rowan,\n\nYour one-time code is ${quillCode}.\n\nEnter it on ${QUILL} within 10 minutes.`,
      );
      return Response.json({});
    }
    if (path !== "/check") return quillPage();
    const ok = (body.code ?? "").replace("-", "") === quillCode;
    tried.push({ site: "quill", ok });
    return Response.json(ok ? { status: "Interview on January 14" } : { problem: "That code is wrong." });
  }

  async function oracle(path: string, body: Record<string, string>, from: string) {
    const status = from.includes("my-profile");
    switch (path) {
      case "/pin": {
        oracleCode = keep(`${1 + Math.floor(Math.random() * 9)}${pick("0123456789", 5)}`);
        if (from.includes("/TesselStudentCareers/")) {
          mail(
            "oracle",
            "Tessel <no-reply@notifications.tessel.example>",
            "Confirm your identity",
            `Hello Rowan,\nUse this code to confirm your identity: ${oracleCode}\nThe code expires in 10 minutes.`,
          );
          return Response.json({});
        }
        const ageMs = ageOf("oracle");
        mail(
          "oracle",
          "marlow.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com",
          "Confirm your identity for job 1234 Summer Internship Program - 25011",
          `Hello, Rowan,\nWe need you to confirm your identity so that your job application is considered for the job 1234 Summer Internship Program - 25011.\nConfirm your identity using this code: ${oracleCode}.\nThe code expires in 10 minutes.\n\nMarlow`,
          ageMs,
        );
        if (ageMs) oracleCode = "";
        return Response.json({});
      }
      case "/check": {
        const ok = body.code === oracleCode;
        tried.push({ site: "oracle", ok });
        if (!ok) return Response.json({ problem: "The verification code is wrong or has expired." });
        return Response.json(status ? { status: "Interview on January 12" } : {});
      }
      case "/apply":
        sent.push({ site: "oracle", name: body.name ?? "", start: body.start ?? "" });
        return Response.json({});
      default:
        return oraclePage(path.endsWith("/status"), !path.includes("/TesselStudentCareers/"));
    }
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls: certificate(),
    async fetch(request) {
      const host = (request.headers.get("host") ?? "").split(":")[0];
      const { pathname } = new URL(request.url);
      const body =
        request.method === "POST" ? ((await request.json().catch(() => ({}))) as Record<string, string>) : {};
      if (host === GREENHOUSE) return greenhouse(pathname, body);
      if (host === ORACLE)
        return oracle(pathname, body, new URL(request.headers.get("referer") ?? request.url).pathname);
      if (host === QUILL) return quill(pathname, body);
      if (host === EMPLOYER)
        return page("Careers at Halden", `<h1>Careers at Halden</h1><iframe src="${GREENHOUSE_JOB}"></iframe>`);
      if (host === LISTINGS && pathname === "/three")
        return page(
          "Three internships",
          `<h1>Three internships</h1><ol>${[GREENHOUSE_JOB, ...PLAIN_JOBS].map((job) => `<li><a href="${job}">${PLAIN[new URL(job).pathname] ?? "Halden"}: Summer intern</a></li>`).join("")}</ol>`,
        );
      if (host === LISTINGS)
        return page(
          "Summer internships",
          `<h1>Summer internships</h1><ol><li><a href="${GREENHOUSE_JOB}">Halden: Summer intern</a></li><li><a href="${ORACLE_JOB}">Marlow: Summer intern</a></li></ol><h2>Status of earlier applications</h2><ol><li><a href="${ORACLE_STATUS}">Marlow: my applications</a></li><li><a href="${QUILL_STATUS}">Quillworks: application status</a></li></ol>`,
        );
      return new Response("not found", { status: 404 });
    },
  });

  return {
    codes,
    tried,
    sent,
    openChrome: (profileDir: string) => chromeMappedTo(server.port!, profileDir),
    stop: () => server.stop(true),
  };
}
