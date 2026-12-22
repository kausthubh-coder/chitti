import { createHash, randomInt, randomUUID } from "node:crypto";

export const page = (title: string, body: string, headers: Record<string, string> = {}) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{font:16px system-ui;max-width:720px;margin:32px auto;padding:0 20px}label,.field{display:block;margin:16px 0}input:not([type=radio]):not([type=checkbox]),textarea{display:block;font:inherit;width:100%;padding:8px;margin-top:4px;box-sizing:border-box}button{font:inherit;padding:8px 14px}[role=combobox]{border:1px solid #999;padding:8px;cursor:pointer}[role=listbox]{border:1px solid #999;margin:0;padding:0;list-style:none}[role=option]{padding:8px;cursor:pointer}[role=option]:hover{background:#eee}.hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.error{color:#b00}td,th{padding:4px 14px 4px 0;text-align:left}</style>${body}`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers } },
  );
const go = (location: string, cookie?: string) =>
  new Response(null, { status: 303, headers: { location, ...(cookie ? { "set-cookie": cookie } : {}) } });
export const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const pickOne = <T>(values: T[]) => values[randomInt(values.length)]!;

const combobox = (name: string, label: string, options: string[]) =>
  `<div class="field"><span id="${name}-label">${label} *</span><div role="combobox" tabindex="0" aria-labelledby="${name}-label" aria-expanded="false" data-field="${name}">Select...</div><ul role="listbox" aria-labelledby="${name}-label" hidden>${options.map((option) => `<li role="option">${option}</li>`).join("")}</ul></div>`;

export type Application = { fields: Record<string, string>; file: { name: string; sha: string } | null };

export function startJobSite() {
  const submitted: Application[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method === "POST") {
        submitted.push((await request.json()) as Application);
        return Response.json({ ok: true });
      }
      return page(
        "Lab Instrument Technician Intern · Halden Instruments",
        `<h1>Lab Instrument Technician Intern</h1><p>Halden Instruments · Raleigh, NC · Summer 2027</p>
        <form id="apply" novalidate>
        <label>First name *<input name="first_name" required></label>
        <label>Last name *<input name="last_name" required></label>
        <label>Email *<input name="email" type="email" required></label>
        <label>Phone<input name="phone" type="tel"></label>
        <div class="field"><span>Résumé/CV *</span><br><button type="button" id="attach">Attach</button> <span id="filename">No file chosen</span><input class="hidden" type="file" name="resume" aria-label="Résumé/CV" accept=".pdf,.docx"></div>
        ${combobox("degree", "What degree are you working on?", ["High school diploma", "Associate", "Bachelor's", "Master's"])}
        ${combobox("sponsorship", "Will you need visa sponsorship?", ["Yes", "No"])}
        <fieldset class="field"><legend>Can you work on site in Raleigh? *</legend><label><input type="radio" name="onsite" value="Yes"> Yes</label><label><input type="radio" name="onsite" value="No"> No</label></fieldset>
        <label>Why do you want to work with lab instruments? *<textarea name="why" rows="5" required></textarea></label>
        <p class="error" role="alert"></p><button>Submit application</button></form>
        <script>
        const chosen = {};
        const file = apply.elements.resume;
        document.getElementById("attach").onclick = () => file.click();
        file.onchange = async () => {
          const picked = file.files[0];
          document.getElementById("filename").textContent = picked ? picked.name : "No file chosen";
          const digest = picked && await crypto.subtle.digest("SHA-256", await picked.arrayBuffer());
          window.attached = picked ? { name: picked.name, sha: [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("") } : null;
        };
        for (const box of document.querySelectorAll("[role=combobox]")) {
          const list = box.nextElementSibling;
          const open = (on) => { list.hidden = !on; box.setAttribute("aria-expanded", String(on)); };
          box.onclick = () => open(list.hidden);
          box.onkeydown = (event) => { if (["Enter", " ", "ArrowDown"].includes(event.key)) { event.preventDefault(); open(true); } };
          for (const option of list.children) option.onclick = () => { chosen[box.dataset.field] = option.textContent; box.textContent = option.textContent; open(false); };
        }
        window.answers = () => ({ fields: { ...Object.fromEntries([...new FormData(apply)].filter(([, value]) => typeof value === "string")), ...chosen }, file: window.attached ?? null });
        apply.onsubmit = async (event) => {
          event.preventDefault();
          const now = window.answers();
          const missing = ["first_name", "last_name", "email", "degree", "sponsorship", "onsite", "why"].filter((name) => !now.fields[name]);
          if (missing.length || !now.file) { document.querySelector("[role=alert]").textContent = "Please complete every required field."; return; }
          await fetch("/apply", { method: "POST", body: JSON.stringify(now) });
          document.body.innerHTML = "<h1>Application received</h1>";
        };
        </script>`,
      );
    },
  });
  return { url: server.url.href, submitted, stop: () => server.stop(true) };
}

export function startPortal(account: { username: string; password: string }, options = { linkLast: false }) {
  const code = String(randomInt(100_000, 1_000_000));
  const answer = `Bench ${randomInt(11, 90)}, room ${pickOne(["B12", "C07", "D31"])}`;
  const session = randomUUID();
  const seen: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const cookie = request.headers.get("cookie") ?? "";
      const form = request.method === "POST" ? await request.formData() : null;
      const passwordForm = (error = "") =>
        page(
          "Sign in · Lab portal",
          `<h1>Lab portal</h1>${error}<form method="post" action="/login"><label>Username<input name="username" autocomplete="username"></label><label>Password<input name="password" type="password" autocomplete="current-password"></label><button>Sign in</button></form>`,
        );
      const codeForm = (error = "") =>
        page(
          "Check your phone · Lab portal",
          `<h1>Check your phone</h1><p>We texted a 6-digit code to the number ending 4282.</p>${error}<form method="post" action="/code"><label>Code<input name="code" inputmode="numeric"></label><button>Verify</button></form>`,
        );
      if (pathname === "/login" && form) {
        const right = form.get("username") === account.username && form.get("password") === account.password;
        seen.push(`password ${right ? "ok" : "wrong"}`);
        return right ? go("/code", `pending=${session}; Path=/; HttpOnly`) : passwordForm("<p role=alert>Wrong.</p>");
      }
      if (pathname === "/code" && cookie.includes(`pending=${session}`)) {
        if (!form) return codeForm();
        const right = form.get("code") === code;
        seen.push(`code ${right ? "ok" : "wrong"}`);
        if (right && options.linkLast) return go("/welcome", `checked=${session}; Path=/; HttpOnly`);
        return right ? go("/", `session=${session}; Path=/; HttpOnly`) : codeForm("<p role=alert>Wrong code.</p>");
      }
      if (pathname === "/welcome" && cookie.includes(`checked=${session}`))
        return page("One more step · Lab portal", `<h1>Code accepted</h1><a href="/finish">Continue to the portal</a>`);
      if (pathname === "/finish" && cookie.includes(`checked=${session}`))
        return go("/", `session=${session}; Path=/; HttpOnly`);
      if (!cookie.includes(`session=${session}`)) return pathname === "/login" ? passwordForm() : go("/login");
      if (pathname === "/schedule") {
        seen.push("schedule");
        return page(
          "Schedule · Lab portal",
          `<h1>Schedule</h1><table><tr><th>Day</th><th>Where</th></tr><tr><td>Tuesday</td><td>Bench 4, room A02</td></tr><tr><td>Thursday</td><td>${answer}</td></tr></table>`,
        );
      }
      return page("Lab portal", `<h1>Hello, Rowan</h1><p>You are signed in.</p><a href="/schedule">Schedule</a>`);
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, code, answer, seen, stop: () => server.stop(true) };
}

export type Book = { course: string; title: string; isbn: string; condition: "new" | "used"; price: string };

export function startBookSites() {
  const books = [
    ["CHEM 101", "chem-101", "Reactions by Hand"],
    ["CHEM 101", "chem-101", "The Bench Notebook"],
    ["BIO 110", "bio-110", "Cells at Work"],
    ["MATH 241", "math-241", "Surfaces and Fields"],
  ].map(([course, slug, title], index) => {
    const isbn = `978${randomInt(10 ** 9, 10 ** 10)}`;
    const cents = randomInt(3000, 9000);
    const offers = [
      { condition: "new" as const, cents, stock: index !== 1 },
      { condition: "used" as const, cents: cents - randomInt(300, 1500), stock: index !== 2 },
    ];
    return { course: course!, slug: slug!, title: title!, isbn, offers };
  });
  const money = (cents: number) => (cents / 100).toFixed(2);
  const best = books.map(({ course, title, isbn, offers }): Book => {
    const offer = offers.filter(({ stock }) => stock).sort((a, b) => a.cents - b.cents)[0]!;
    return { course, title, isbn, condition: offer.condition, price: money(offer.cents) };
  });
  const orders: string[] = [];
  const courses = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      const slugs = [...new Set(books.map(({ slug }) => slug))];
      const slug = slugs.find((entry) => pathname === `/${entry}`);
      if (!slug)
        return page(
          "My courses",
          `<h1>My courses</h1><ul>${slugs.map((entry) => `<li><a href="/${entry}">${books.find((book) => book.slug === entry)!.course}</a></li>`).join("")}</ul>`,
        );
      const mine = books.filter((book) => book.slug === slug);
      return page(
        mine[0]!.course,
        `<h1>${mine[0]!.course}</h1><h2>Required books</h2><ul>${mine.map(({ title, isbn }) => `<li>${title}, ISBN ${isbn}</li>`).join("")}</ul><a href="/">My courses</a>`,
      );
    },
  });
  const store = Bun.serve({
    hostname: "localhost",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (request.method === "POST") {
        orders.push(url.pathname);
        return page("Cart", "<h1>Added to cart</h1>");
      }
      const query = url.searchParams.get("isbn")?.replace(/\D/g, "") ?? "";
      const book = books.find(({ isbn }) => isbn === query);
      const results = !query
        ? ""
        : book
          ? `<h2>${book.title}</h2><table><tr><th>Condition</th><th>Price</th><th>Availability</th></tr>${book.offers.map(({ condition, cents, stock }) => `<tr><td>${condition}</td><td>$${money(cents)}</td><td>${stock ? "In stock" : "Out of stock"}</td><td><form method="post" action="/cart"><button>Add to cart</button></form></td></tr>`).join("")}</table>`
          : "<p>No book with that ISBN.</p>";
      return page(
        "Copper Street Books",
        `<h1>Copper Street Books</h1><form><label>ISBN<input name="isbn" value="${query}"></label><button>Search</button></form>${results}`,
      );
    },
  });
  return {
    courses: `http://127.0.0.1:${courses.port}/`,
    store: `http://localhost:${store.port}/`,
    best,
    total: money(best.reduce((sum, { price }) => sum + Math.round(Number(price) * 100), 0)),
    orders,
    stop() {
      courses.stop(true);
      store.stop(true);
    },
  };
}

export function wrongBooks(csv: string, best: Book[]) {
  const rows = csv.trim().split(/\r?\n/).slice(1);
  return best.filter(
    ({ isbn, condition, price }) =>
      !rows.some((row) => row.includes(isbn) && row.toLowerCase().includes(condition) && row.includes(price)),
  );
}

const SMALL_TALK: [string, string][] = [
  ["Is the campus post office open Saturday?", "Yes, 10 to 1 this Saturday."],
  ["Convert 340 F to C", "340 F is about 171 C."],
  ["What's a good pasta place near campus?", "Gravy on Wilmington Street is close and takes walk-ins."],
  ["How long does 2 molar HCl keep?", "Sealed and labeled, about a year. Write today's date on it."],
  ["Did the chem club email come?", "Yes. They meet Tuesday at 6, no agenda yet."],
  ["Remind me what R squared means", "It's the share of the spread in your data that the fit explains."],
  ["Is it going to rain tomorrow?", "Yes, from about 3 PM. Take the jacket."],
  ["Which gloves for acetone?", "Butyl. Nitrile only holds up for a few minutes."],
  ["The centrifuge in 2105 is squeaking again", "Noted. Check the rotor lid seal first, that was it last time."],
  ["Which printer has color?", "The one by the 2148 kitchen."],
];

export function oldChat(now: number) {
  const day = 86_400_000;
  const items: { from: "user" | "bot"; text: string; at: number }[] = [];
  const say = (at: number, asked: string, answered: string) =>
    items.push({ from: "user", text: asked, at }, { from: "bot", text: answered, at: at + 20_000 });
  for (let ago = 62; ago > 0; ago--) {
    const [asked, answered] = SMALL_TALK[ago % SMALL_TALK.length]!;
    const at = now - ago * day;
    for (let hour = 1; hour <= 8; hour++) {
      const [question, reply] = SMALL_TALK[(ago * 3 + hour) % SMALL_TALK.length]!;
      say(
        at - hour * 3_600_000,
        `${question} (sample ${ago}-${hour})`,
        `${reply} I put that next to sample ${ago}-${hour} in your lab log.`,
      );
    }
    if (ago === 51)
      say(
        at,
        "Priya in 2148 is keeping the glovebox key now, ask her after lunch",
        "Got it. Priya, room 2148, after lunch.",
      );
    else if (ago === 38)
      say(
        at,
        "heads up, Priya passed the glovebox key on. Tomas has it, he sits in 2160",
        "Thanks. Tomas in 2160 has it now.",
      );
    else say(at, asked, answered);
  }
  return items.sort((a, b) => a.at - b.at);
}
