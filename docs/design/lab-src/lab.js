(() => {
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/* Lucide paths */
const I = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  brain: '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"/><path d="M17.599 6.5a3 3 0 0 0 .399-1.375"/><path d="M6.003 5.125A3 3 0 0 0 6.401 6.5"/><path d="M3.477 10.896a4 4 0 0 1 .585-.396"/><path d="M19.938 10.5a4 4 0 0 1 .585.396"/><path d="M6 18a4 4 0 0 1-1.967-.516"/><path d="M19.967 17.484A4 4 0 0 1 18 18"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  give: '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
  kb: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5"/>',
};
const ic = (n, c = "") => `<svg class="i ${c}" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
/* Brand marks from simple-icons, on white tiles */
const brand = (k, cls = "") => BRAND[k] ? `<span class="logo ${cls}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${BRAND[k][1]}" fill="#${BRAND[k][0]}"/></svg></span>` : `<span class="logo ${cls}" style="color:#333;font:600 13px/1 var(--font)">${k[0].toUpperCase()}</span>`;
const CODEX = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 8l4 4-4 4M12.5 16.5h5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const hlogo = (h) => h === "codex" ? `<span class="lg codex">${CODEX}</span>` : `<span class="lg claude"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${BRAND.claude[1]}" fill="#${BRAND.claude[0]}"/></svg></span>`;
const H = { codex: ["Codex", "Sol"], claude: ["Claude", "Opus"] };

/* State */
const S = {
  screen: "bots", device: "desktop", theme: "light", avatar: "blob",
  bot: "school", phoneChat: false, take: false, watch: false, menu: false,
  school: 0, paid: false, answer: null, conn: "gmail", mem: "team", notes: false, info: false, you: false,
};
const NOTES = (() => { try { return JSON.parse(localStorage.getItem("chitti-lab-notes") || "[]"); } catch { return []; } })();
const saveNotes = () => { try { localStorage.setItem("chitti-lab-notes", JSON.stringify(NOTES)); } catch {} };

/* Bots */
const BOTS = {
  school: { color: "blue", h: "codex", blob: 0, task: "Problem Set 4" },
  infra: { color: "teal", h: "codex", blob: 1, task: "kausthubh.dev" },
  inbox: { color: "orange", h: "claude", blob: 2, task: "Morning cleanup" },
  research: { color: "purple", h: "claude", blob: 1, task: "Laptop stand" },
  errands: { color: "green", h: "codex", blob: 0, task: "Dentist" },
};
function state(id) {
  if (id === "school") return S.school === 0 ? ["need", "Moodle wants a Duo check. Tap to take over.", "3:04"] : S.school === 1 ? ["need", "Ready to submit. Approve?", "3:06"] : ["done", "Submitted at 3:07 PM.", "3:07"];
  if (id === "infra") return S.paid ? ["done", "Renewed to Oct 2027.", "3:08"] : ["need", "Pay $12.20 to renew kausthubh.dev?", "2:51"];
  if (id === "inbox") return S.answer ? ["done", "Done. I'll keep the other two.", "3:09"] : ["need", "Unsubscribe from which?", "7:02"];
  if (id === "research") return ["work", "Reading reviews for the Nulaxy C1…", "now"];
  return ["done", "Booked Tue Oct 28 at 4:30.", "11:02"];
}
const ORDER = { need: 0, work: 1, done: 2 };
const ordered = () => Object.keys(BOTS).sort((a, b) => ORDER[state(a)[0]] - ORDER[state(b)[0]]);

/* Avatars: Grok's blobs, eyes show state */
const BLOBS = [
  "M12 1.8c5.6 0 10.2 3.9 10.2 10.1 0 6.1-4.4 10.3-10.2 10.3S1.8 18 1.8 11.9C1.8 5.7 6.4 1.8 12 1.8z",
  "M12.6 2c5.2.3 9.6 4.6 9.4 10.4-.2 5.6-4.6 9.8-10.3 9.6C6 21.8 1.8 17.6 2 11.8 2.2 6 6.9 1.7 12.6 2z",
  "M11.4 2.2c6-.6 10.9 3.6 10.6 9.6-.3 6-4.6 10.4-10.5 10.2C5.8 21.8 2 17.8 2 12.2 2 6.9 5.9 2.8 11.4 2.2z",
];
function eyes(st) {
  const W = 'fill="#fff"', P = 'fill="#17140f"';
  if (st === "work") return `<g class="eyes"><ellipse cx="8.8" cy="11" rx="2.2" ry="2.7" ${W}/><ellipse cx="15.2" cy="11" rx="2.2" ry="2.7" ${W}/><g class="pp" style="transform:translate(1px,0.4px)"><circle cx="8.8" cy="11" r="1.15" ${P}/><circle cx="15.2" cy="11" r="1.15" ${P}/></g></g>`;
  if (st === "need") return `<g class="eyes"><circle cx="8.6" cy="10.6" r="2.9" ${W}/><circle cx="15.4" cy="10.6" r="2.9" ${W}/><g class="pp"><circle cx="8.6" cy="10.6" r="1.5" ${P}/><circle cx="15.4" cy="10.6" r="1.5" ${P}/></g></g>`;
  return `<g class="eyes"><path d="M6.6 12q2.2-2.8 4.4 0M13 12q2.2-2.8 4.4 0" stroke="#17140f" stroke-width="1.6" fill="none" stroke-linecap="round"/></g>`;
}
function av(id, size = 40, dot = true) {
  const b = BOTS[id], [st] = state(id), c = `var(--${b.color})`;
  const d = dot && st !== "done" ? `<i class="st ${st}"></i>` : "";
  if (S.avatar === "tile") return `<span class="av tile" style="--c:${c};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px">${id[0].toUpperCase()}${d}</span>`;
  const delay = -(Object.keys(BOTS).indexOf(id) * 0.7).toFixed(1);
  return `<span class="av blob ${st}" style="width:${size}px;height:${size}px;--d:${delay}s"><svg viewBox="0 0 24 24"><g class="body"><path d="${BLOBS[b.blob]}" style="fill:${c}"/>${eyes(st)}</g></svg>${d}</span>`;
}

/* A drawn Mac screen with Chrome */
function mac(kind, opts = {}) {
  const tabs = (on) => `<div class="tabs">
    <span class="${on === "moodle" ? "on" : ""} mine" style="--c:var(--blue)">Moodle · Econ 201</span>
    <span class="${on === "amazon" ? "on" : ""} mine" style="--c:var(--purple)">Laptop stands</span>
    <span class="${on === "cf" ? "on" : ""} mine" style="--c:var(--teal)">Cloudflare</span></div>`;
  const cursor = opts.cursor ? `<svg class="cur" style="left:${opts.cursor[0]}%;top:${opts.cursor[1]}%" viewBox="0 0 24 24"><path d="M4 2l16 9-7 2-3 7z" fill="#111" stroke="#fff" stroke-width="1.5"/></svg>` : "";
  let site = "", url = "";
  if (kind === "duo") {
    url = "sso.school.edu/duo";
    site = `<div class="site"><div class="h">Check your phone</div><div>Duo pushed a login request to your iPhone.</div>
      <div class="o"><b>Duo Push</b><i data-t="Send me a push"></i></div><div class="o"><b>Passcode</b><i data-t="Enter a passcode"></i></div><div class="o"><b>Phone call</b><i data-t="Call me"></i></div></div>`;
  } else if (kind === "upload") {
    url = "moodle.school.edu/mod/assign";
    site = `<div class="site"><div class="h">Problem Set 4</div><div>Due Mon Oct 27, 11:59 PM</div><div class="o"><b>PS4_final.pdf</b><span>uploaded</span></div><div class="bar"></div><div class="bar s"></div></div>`;
  } else if (kind === "amazon") {
    url = "amazon.com/s?k=laptop+stand+14+inch";
    site = `<div class="site"><div class="bar s"></div><div class="prods"><div>Nulaxy C1</div><div>Rain mStand</div><div>Lamicall</div><div>OMOTON</div></div></div>`;
  } else {
    url = "dash.cloudflare.com/registrar";
    site = `<div class="site"><div class="h">kausthubh.dev</div><div>Expires Oct 30, 2026</div><div class="o"><b>Auto-renew</b><span>off</span></div><div class="o"><b>Renew for 1 year</b><i data-t="$12.20"></i></div></div>`;
  }
  const on = kind === "duo" || kind === "upload" ? "moodle" : kind === "amazon" ? "amazon" : "cf";
  const term = opts.term ? `<div class="term">$ wrangler deploy<br>✓ chitti-hooks deployed<br>$ _</div>` : "";
  return `<div class="mac" role="img" aria-label="The Mac's screen"><div class="mb"></div><div class="win">${tabs(on)}<div class="url">${url}</div>${site}</div>${term}<div class="dock"><i></i><i></i><i></i><i></i></div>${cursor}</div>`;
}

/* Chat: plain bubbles, steps as one quiet line */
const me = (t) => `<div class="msg me" data-c="your message">${esc(t)}</div>`;
const bot = (t) => `<div class="msg" data-c="bot message">${t}</div>`;
const steps = (t) => `<button class="steps" data-c="what the bot did">${ic("right")}${t}</button>`;
const day = (t) => `<div class="day">${t}</div>`;
const card = (body, c) => `<div class="msg card" data-c="${c}">${body}</div>`;
const screenBtn = (kind, label, act = "take", cursor) => `<button class="screen" data-act="${act}" aria-label="${label}">${mac(kind, { cursor })}<span class="live"><i></i>Live</span><span class="go">${ic(act === "watch" ? "monitor" : "hand", "s")}${label}</span></button>`;

function chatFor(id) {
  if (id === "school") {
    let h = day("Today") + me("Submit problem set 4 for Econ 201 on Moodle when it's ready. The PDF is in Drive.")
      + steps("Searched Drive, read PS4_final.pdf")
      + bot("Found it. All 5 questions are answered, so I'm signing in to Moodle.")
      + `<div class="file"><span class="fi">PDF</span><span>PS4_final.pdf<small>6 pages · from Drive</small></span></div>`
      + steps("Opened Moodle in Chrome, 1Password filled your school login");
    if (S.school === 0) return h + card(`<span class="flag">${ic("hand", "s")}Needs you</span>
        ${screenBtn("duo", "Take over", "take", [44, 56])}
        <p class="d">Moodle wants a Duo check, and I sent the push to your phone. Approve it, or take over and pick another way.</p>
        <div class="acts"><button class="btn pri press" data-act="take">Take over</button><button class="btn press" data-act="duo-ok">I approved it</button></div>`, "blocked card");
    h += steps(S.tookOver ? "You had the Mac for 0:48, then gave it back" : "You approved Duo on your phone")
      + bot("I'm in. PS4_final.pdf is uploaded to Problem Set 4.");
    if (S.school === 1) return h + card(`<span class="flag">${ic("shield", "s")}Approve to submit</span><p class="t">Submit Problem Set 4?</p>
        <div class="rows"><dl class="kv"><dt>Course</dt><dd>Econ 201</dd><dt>File</dt><dd>PS4_final.pdf, 6 pages</dd><dt>Due</dt><dd>Mon Oct 27, 11:59 PM</dd></dl></div>
        <div class="acts"><button class="btn pri press" data-act="submit">Submit</button><button class="btn press">Not yet</button></div>`, "approval card: submit");
    return h + steps("You approved") + bot("Submitted at 3:07 PM. I'll tell you when grades post.");
  }
  if (id === "infra") {
    let h = day("Today") + me("Renew kausthubh.dev before it lapses.") + steps("Checked Cloudflare Registrar")
      + bot("It expires Thursday. A year costs $12.20 on the Visa in 1Password.");
    if (!S.paid) return h + card(`<span class="flag">${ic("shield", "s")}Approve to pay</span><p class="t">Pay $12.20 to Cloudflare?</p>
      <div class="rows"><dl class="kv"><dt>For</dt><dd>kausthubh.dev, 1 year</dd><dt>Card</dt><dd>Visa ending 4242</dd></dl></div>
      <div class="acts"><button class="btn pri press" data-act="pay">Pay $12.20</button><button class="btn press">Not now</button></div>`, "approval card: pay");
    return h + steps("You approved $12.20") + bot("Renewed. It now expires Oct 30, 2027.");
  }
  if (id === "inbox") {
    let h = day("Today, 7:00 AM") + bot("Morning! I archived 28 threads.") + bot("Three senders mail you every day, and you haven't opened any of them in 60 days.");
    const opts = [["A", "Medium Daily Digest"], ["B", "LinkedIn Job Alerts"], ["C", "Product Hunt Daily"], ["D", "All three"], ["E", "Keep them all"]];
    if (!S.answer) return h + card(`<p class="t">Unsubscribe from which?</p><div class="rows">${opts.map(([k, t]) => `<button class="opt" data-act="answer" data-v="${k}"><span class="k">${k}</span>${t}</button>`).join("")}</div>`, "question card");
    const pick = opts.find((o) => o[0] === S.answer);
    return h + me(`${pick[0]}. ${pick[1]}`) + steps(`Unsubscribed from ${pick[1]}`) + bot("Done. I'll keep the other two.");
  }
  if (id === "research") {
    return day("Today") + me('Find me a laptop stand under $40 that fits a 14" MacBook.') + steps("Searched Amazon and RTINGS, 4 picks so far")
      + card(`${screenBtn("amazon", "Watch", "watch", [30, 62])}<p class="d">Reading reviews for the Nulaxy C1 now.</p>`, "watch card")
      + `<div class="typing"><i></i><i></i><i></i></div>`;
  }
  return day("Yesterday") + me("Book a dentist cleaning next week, afternoons.") + steps("Signed in to Zocdoc with Chitti's passkey, added to Calendar")
    + bot("Booked Tue Oct 28 at 4:30 with Dr. Patel. It's on your calendar.");
}

/* Composer: + circle and a pill input. Chitti picks Codex or Claude for each message. */
function composer(id) {
  return `<div class="comp" data-c="composer"><div class="row"><button class="fab" aria-label="Attach">${ic("plus")}</button>
    <div class="field"><span class="ph">Ask ${id}</span><span class="mic">${ic("mic", "s")}</span></div></div></div>`;
}

/* Desktop */
function sidebar() {
  const row = (id) => {
    const [st, line, tm] = state(id);
    return `<button class="bot" data-act="bot" data-v="${id}" aria-current="${S.screen === "bots" && S.bot === id}" data-c="bot row">${av(id)}<span class="nm"><b>${id}</b></span><span class="tm ${st === "need" ? "need" : ""}">${tm}</span><span class="ln">${line}</span></button>`;
  };
  const nav = (k, icn, label, dot) => `<button class="navi" data-act="screen" data-v="${k}" aria-current="${S.screen === k}" aria-label="${label}" title="${label}">${ic(icn)}${dot ? '<i class="ndot"></i>' : ""}</button>`;
  return `<aside class="side" data-c="sidebar"><div class="stop"><span class="plogo" title="Chitti">${LOGO}</span><button class="search" data-act="screen" data-v="palette">${ic("search", "s")}Search<span class="kbd">Ctrl K</span></button><button class="fab" data-act="screen" data-v="new" aria-label="New bot">${ic("plus")}</button></div>
    ${ordered().map(row).join("")}
    <div class="foot">${nav("conn", "plug", "Connections", true)}${nav("memory", "brain", "Memory")}${nav("usage", "gauge", "Usage")}<span class="grow"></span>
      <button class="face" data-act="youmenu" aria-label="You" title="Kausthubh">K</button></div>
    ${S.you ? `<div class="menu youmenu" data-c="your menu"><div class="mi"><span class="face">K</span><span class="grow"><b>Kausthubh</b><span>kausthubh2007@gmail.com</span></span></div><a class="mi" href="http://dashboard/">${ic("monitor", "s")}<span class="grow">Mac dashboard<span>dashboard/</span></span></a><a class="mi" href="http://t3/">${ic("chat", "s")}<span class="grow">T3 Code<span>t3/</span></span></a><button class="mi">${ic("key", "s")}<span class="grow">Settings</span></button></div>` : ""}</aside>`;
}
function pane(id) {
  const conns = { school: ["drive", "gmail", "moodle"], infra: ["cf", "github"], inbox: ["gmail", "cal"], research: ["notion", "chrome"], errands: ["cal", "chrome"] }[id];
  const routines = { school: [["Check Moodle for new work", "Weekdays at 4:00 PM"], ["Grades posted", "When Moodle emails you"]], inbox: [["Morning cleanup", "Every day at 7:00 AM"]], infra: [["Renewals", "1st of each month"]], research: [], errands: [] }[id];
  const about = { school: "Handles Moodle: finds work, uploads it, asks before submitting.", infra: "Looks after your domains, servers and accounts.", inbox: "Keeps Gmail tidy every morning.", research: "Finds and compares things to buy.", errands: "Books appointments and small chores." }[id];
  const facts = { school: 3, infra: 1, inbox: 2, research: 1, errands: 1 }[id];
  return `<aside class="pane" data-c="bot details"><div class="phead">${av(id, 56)}<span class="grow"><b>${id}</b><span>${about}</span></span><button class="btn ico" data-act="info" aria-label="Close">${ic("x")}</button></div>
    <div><h4>Routines<button class="btn ico" aria-label="Add routine">${ic("plus", "s")}</button></h4>${routines.length ? routines.map(([t, s2]) => `<div class="lrow">${ic("zap", "s")}<span class="grow">${t}<span>${s2}</span></span></div>`).join("") : `<p class="meta">None yet.</p>`}</div>
    <div><h4>Can use</h4><div style="display:flex;gap:6px">${conns.map((k) => brand(k, "sm")).join("")}</div></div>
    <div><h4>Remembers</h4><button class="lrow" data-act="screen" data-v="memory" style="width:100%">${ic("brain", "s")}<span class="grow">${facts} facts of its own<span>plus 4 that every bot shares</span></span>${ic("right", "s")}</button></div></aside>`;
}
function desktop() {
  const over = S.screen === "new" ? newBot() : S.screen === "palette" ? palette() : "";
  if (["conn", "memory", "usage"].includes(S.screen)) {
    const page = S.screen === "conn" ? connections() : S.screen === "memory" ? memory() : usage();
    return { cls: "desk wide", html: `${sidebar()}<div class="col"><div class="scroll">${page}</div></div>${over}` };
  }
  const id = S.bot;
  const head = `<div class="chathead"><button class="namepill" data-act="info" aria-expanded="${S.info}" data-c="bot name: opens details">${av(id, 32, false)}${id}<span class="chip">${BOTS[id].task}</span></button><span class="grow"></span>${id === "inbox" ? "" : `<button class="fab" data-act="watch" aria-label="See ${id}'s screen" title="See ${id}'s screen">${ic("monitor")}</button>`}</div>`;
  return { cls: `desk${S.info ? "" : " wide"}`, html: `${sidebar()}<div class="col">${head}<div class="scroll"><div class="chat">${chatFor(id)}</div></div>${composer(id)}</div>${S.info ? pane(id) : ""}${over}${S.take ? takeover(false) : ""}` };
}

/* Take over */
function takeover(phone) {
  if (S.watch) {
    const w = S.bot, k2 = w === "research" ? "amazon" : w === "school" ? (S.school === 0 ? "duo" : "upload") : "cf";
    const where = { school: "Chrome tab 1", research: "Chrome tab 2", infra: "Chrome and Terminal", errands: "Chrome tab 4" }[w];
    return `<div class="take" data-c="watch view"><div class="tbar">${av(w, 28, false)}<b>${w}'s screen</b><span class="meta">${where} · it keeps working while you watch</span><span class="grow"></span>
    <button class="btn press" data-act="close-take">Close</button><button class="btn give press" data-act="watch-take">${ic("hand", "s")}Take over</button></div>
    <div class="stagein">${mac(k2, { cursor: [30, 62], term: w === "infra" })}</div><div class="tfoot">Live</div></div>`;
  }
  const id = S.bot, kind = id === "research" ? "amazon" : id === "infra" ? "cf" : S.school === 0 ? "duo" : "upload";
  const give = `<button class="btn give press" data-act="give">${ic("give", "s")}Give back to ${id}</button>`;
  if (phone) return `<div class="take" data-c="take over (phone)"><div class="tbar"><span class="rec"></span><b>You have the Mac</b><span class="meta">${id} is paused</span><span class="grow"></span><button class="btn ico" data-act="close-take" aria-label="Close" style="width:44px;height:44px">${ic("x")}</button></div>
    <div class="stagein">${mac(kind, { cursor: [44, 56] })}</div>
    <div class="tfoot"><div class="keys"><button class="btn">${ic("kb", "s")}Keys</button><button class="btn">Esc</button><button class="btn">Paste</button></div>${give}</div></div>`;
  return `<div class="take" data-c="take over"><div class="tbar"><span class="rec"></span><b>You have the Mac</b><span class="meta">${id} is paused · 0:48</span><span class="grow"></span>
    <button class="btn press" data-act="close-take">Cancel</button>${give}</div>
    <div class="stagein">${mac(kind, { cursor: [44, 56] })}</div>
    <div class="tfoot"><span class="lrow">${av("research", 18)}research keeps browsing in its tab</span><span class="lrow">${av("infra", 18)}infra waits while you drive</span></div></div>`;
}

/* Connections: dashboard tiles, Critly hairline panels */
const APPS = [
  ["gmail", "Gmail", "kausthubh2007@gmail.com", ["inbox", "school"], 14],
  ["drive", "Google Drive", "same Google account", ["school", "research"], 9],
  ["cal", "Google Calendar", "same Google account", ["errands", "inbox"], 7],
  ["github", "GitHub", "kausthubh", ["infra"], 31],
  ["cf", "Cloudflare", "Kausthubh's account", ["infra"], 22],
  ["notion", "Notion", "Personal workspace", ["research"], 12],
  ["linear", "Linear", "kriyan team", [], 18],
  ["discord", "Discord", "Expired Oct 22", [], 0, true],
];
function connections() {
  const pol = (name, tool, on) => `<div class="pol"><span>${name}<code>${tool}</code></span><span class="seg3">${["Allow", "Ask", "Never"].map((r) => `<span class="${r === on ? `on ${r === "Ask" ? "ask" : ""}` : ""}">${r}</span>`).join("")}</span></div>`;
  const detail = `<div class="detail" data-c="account rules">${pol("Read and search", "gmail.search, get", "Allow")}${pol("Draft and label", "gmail.draft, modify", "Allow")}${pol("Send and forward", "gmail.send, forward", "Ask")}${pol("Delete", "gmail.trash", "Never")}
    <div class="who"><span class="meth">${av("inbox", 18, false)}inbox · all of the above</span><span class="meth">${av("school", 18, false)}school · read only</span><span class="meth">${ic("plus", "s")}Give a bot access</span></div></div>`;
  const accounts = `<div class="panel" data-c="accounts">${APPS.map(([k, n, s, used, tools, bad]) => `<button class="pr" data-act="conn" data-v="${k}" aria-expanded="${S.conn === k}">${brand(k)}<span class="grow"><b>${n}</b><span>${s}</span></span>
      ${bad ? `<span class="btn">Reconnect</span>` : `<span class="stack">${used.map((x) => av(x, 22, false)).join("")}</span><span class="status"><i class="dot"></i>${tools} tools</span>`}</button>${S.conn === k && !bad ? detail : ""}`).join("")}
    <button class="pr"><span class="logo plus">${ic("plus", "s")}</span><span class="grow"><b>Connect an account</b><span>Google, Microsoft, any MCP server or API</span></span></button></div>`;
  const L = [["github", "github.com", "Chitti's passkey", "Passkey", ""], ["cf", "cloudflare.com", "Saved session, 12 days left", "Session", ""], ["moodle", "moodle.school.edu", "Password, then Duo", "You: Duo", "you"], ["amazon", "amazon.com", "Password, then a text code", "You: SMS", "you"], ["chase", "chase.com", "Bots can't sign in here", "Off", ""]];
  const logins = `<div class="panel" data-c="logins">${L.map(([k, s, d, m, cls]) => `<div class="pr">${brand(k)}<span class="grow"><b>${s}</b><span>${d}</span></span><span class="meth ${cls}">${cls ? ic("hand", "s") : m === "Passkey" ? ic("key", "s") : ""}${m}</span></div>`).join("")}</div>`;
  const log = `<div class="log" data-c="activity">${[["3:08", "infra", "cloudflare.registrar.renew", "<b>you approved</b>"], ["3:01", "school", "drive.files.get", "allowed"], ["2:44", "research", "notion.pages.create", "allowed"], ["7:02", "inbox", "gmail.modify ×28", "allowed"], ["Thu", "inbox", "gmail.send", "<em>you declined</em>"]].map(([t, b, tool, r]) => `<span>${t.padEnd(5, " ")}</span> ${b.padEnd(9, " ")} ${tool.padEnd(28, " ")} ${r}`).join("<br>")}</div>`;
  return `<div class="page"><div class="ph1"><h2>Connections</h2><p>Your accounts live in Executor on the Mac. Bots reach them through Chitti, under your rules.</p></div>
    <div class="tiles" data-c="summary tiles"><div class="tile"><span>Accounts</span><b>7</b></div><div class="tile"><span>Tool calls today</span><b>412</b></div><div class="tile"><span>Asked you, this week</span><b>3</b></div><div class="tile need"><span>Needs you</span><b>1</b></div></div>
    <div class="sec"><h3>Accounts</h3>${accounts}</div>
    <div class="sec"><h3>Logins<span>1Password · agent vault · 45 items</span></h3>${logins}</div>
    <div class="sec"><h3>Recent activity</h3>${log}</div></div>`;
}

/* Memory: kriyan's calm column */
function memory() {
  const scopes = ["team", "school", "inbox", "infra", "research"];
  const F = {
    team: [["Goes by Kausthubh; Eastern time.", "you said it · Oct 2"], ["Purchases use the Visa ending 4242, and always ask first.", "you said it · Oct 3"], ["Likes short replies; reads on his phone between classes.", "learned from chats · Oct 24", 1], ["Dentist: Dr. Patel at BrightSmile, afternoons only.", "errands · Oct 24", 1]],
    school: [["Courses: Econ 201, CS 220, Writing 150.", "Moodle · Oct 20"], ["Submissions need your OK, even when finished early.", "you said it · Oct 3"], ["Problem Set 4 submitted Fri 3:07 PM.", "receipt · today", 1]],
    inbox: [["Never unsubscribe from school or bank senders.", "you said it · Oct 12"], ["Keep Lenny's Newsletter.", "your answer · today", 1]],
    infra: [["Domains renew through Cloudflare Registrar.", "Cloudflare · Oct 18"]],
    research: [["Under $40 unless told otherwise.", "you said it · Oct 24", 1]],
  }[S.mem];
  const col = S.mem === "team" ? "var(--ink3)" : `var(--${BOTS[S.mem].color})`;
  const chips = `<div class="scopes" data-c="memory scopes">${scopes.map((s) => `<button class="scope ${S.mem === s ? "on" : ""}" data-act="mem" data-v="${s}">${s === "team" ? "Everyone" : `<i class="dot" style="--c:var(--${BOTS[s].color})"></i>${s}`}</button>`).join("")}</div>`;
  const list = `<div data-c="facts">${F.map(([t, src, nw]) => `<div class="fact"><i class="dot" style="--c:${col}"></i><div>${t}${nw ? "<em>New</em>" : ""}</div><div class="src">${src}</div><div class="acts"><button class="btn ico" aria-label="Pin">${ic("pin", "s")}</button><button class="btn ico" aria-label="Edit">${ic("pencil", "s")}</button><button class="btn ico" aria-label="Forget">${ic("trash", "s")}</button></div></div>`).join("")}</div>`;
  const review = `<div class="review" data-c="nightly tidy"><b>Last night's tidy wants to merge two facts</b><div><s>Prefers brief answers.</s><br>Likes short replies; reads on his phone between classes.</div><div class="acts"><button class="btn pri">Merge</button><button class="btn">Keep both</button></div></div>`;
  const convo = `<div class="sec" data-c="conversations"><h3>Conversations<span>a fresh session starts when a task ends</span></h3>
    ${[["school", 41, "last compacted Oct 21"], ["inbox", 63, "compacts at 85%"], ["research", 18, "fresh since Oct 23"], ["infra", 12, "last compacted Oct 19"]].map(([b, p, s]) => `<div class="goal"><div class="top">${b}<span>${p}% · ${s}</span></div><div class="track" style="--p:${p}%;--c:var(--${BOTS[b].color});--pace:85%"><i></i><b></b></div></div>`).join("")}</div>`;
  return `<div class="page"><div class="ph1"><h2>Memory</h2><div class="stats"><span><b>23</b> facts</span><span><b>4</b> new this week</span><span>tidied <b>3:00 AM</b></span></div></div>
    ${review}<div class="sec">${chips}${list}</div>${convo}</div>`;
}

/* Usage: kriyan's progress page */
function usage() {
  const parts = [["school", 8, "var(--blue)"], ["research", 5, "var(--purple)"], ["infra", 3, "var(--teal)"], ["T3 threads", 8, "var(--ink2)"]];
  const friend = "color-mix(in oklch, var(--ink3) 45%, transparent)";
  const split = `<div class="split" data-c="who used the window">${parts.map(([, f, c]) => `<i style="--f:${f};--c:${c}"></i>`).join("")}<i class="hatch" style="--f:5"></i><i style="--f:9;--c:${friend}"></i><i class="rest" style="--f:62"></i></div>
    <div class="legend">${parts.map(([n, f, c]) => `<span><i class="dot" style="--c:${c}"></i>${n} ${f}%</span>`).join("")}<span><i class="hatch"></i>can't tell 5%</span><span><i class="dot" style="--c:${friend}"></i>friend 9%</span></div>`;
  const goal = (n, p, pace, s) => `<div class="goal"><div class="top">${n}<span>${s}</span></div><div class="track" style="--p:${p}%;--pace:${pace}%"><i></i><b></b></div></div>`;
  const heat = (() => {
    let cells = "", seed = 7;
    for (let w = 0; w < 12; w++) for (let d = 0; d < 7; d++) { seed = (seed * 37 + 11) % 101; const a = seed % 5 === 0 ? 0 : 15 + (seed % 70); cells += a ? `<i style="--a:${a}%"></i>` : `<i class="z"></i>`; }
    return `<div class="heatwrap"><div class="days"><span>M</span><span></span><span>W</span><span></span><span>F</span><span></span><span>S</span></div><div class="heat">${cells}</div></div>`;
  })();
  return `<div class="page"><div class="ph1"><h2>Usage</h2><p>Codex runs on your friend's plan, so your part is an estimate. Your T3 threads count too.</p></div>
    <div class="figs" data-c="headline numbers"><div class="fig"><b>24–29%</b><span>yours, this 5-hour window</span></div><div class="fig"><b>38%</b><span>plan used, resets 4:10 PM</span></div><div class="fig"><b>5.2M</b><span>your tokens today</span></div></div>
    <div class="sec">${split}</div>
    <div class="sec" data-c="limits"><h3>Limits<span>the line is an even pace to the reset</span></h3>${goal("Codex · 5-hour", 38, 60, "38% · resets 4:10 PM")}${goal("Codex · weekly", 22, 45, "22% · resets Thu")}${goal("Claude · 5-hour", 12, 30, "12% · resets 5:30 PM")}${goal("Claude · weekly", 30, 70, "30% · resets Tue")}</div>
    <div class="sec" data-c="history"><h3>Your last 12 weeks</h3>${heat}</div></div>`;
}

/* New bot sheet and search */
function newBot() {
  return `<div class="scrim" data-act="screen" data-v="bots"></div><div class="sheet" data-c="new bot sheet"><h3>New bot</h3>
    <label class="fl"><span>Name</span><span class="in">money</span></label>
    <label class="fl"><span>What it's for</span><span class="in ta">Track subscriptions and bills. Cancel anything I stop using, after asking.</span></label>
    <div class="fl"><span>Can use</span><div class="picks"><span class="pick on">${brand("gmail")}Gmail</span><span class="pick">${brand("drive")}Drive</span><span class="pick on">${brand("chrome")}Chrome</span><span class="pick">${brand("cal")}Calendar</span></div></div>
    <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn ghost" data-act="screen" data-v="bots">Cancel</button><button class="btn pri press" data-act="screen" data-v="bots">Create money</button></div></div>`;
}
function palette() {
  const it = (icn, t, m, sel) => `<button class="pi" aria-selected="${!!sel}">${icn}<span>${t}</span><span class="meta">${m}</span></button>`;
  return `<div class="scrim" data-act="screen" data-v="bots"></div><div class="pal" data-c="search"><div class="pin">${ic("search")}<span>pay</span><span class="caret"></span></div>
    ${it(av("infra", 24, false), "Approve $12.20 for kausthubh.dev", "infra", true)}${it(av("errands", 24, false), "Ask errands to pay the parking ticket", "Enter")}${it(av("inbox", 24, false), "inbox: find my last payslip", "")}${it(ic("gauge"), "Usage", "")}</div>`;
}

/* Phone */
function phone() {
  const sbar = `<div class="sbar"><span>3:04</span><span>5G</span></div>`;
  const need = Object.keys(BOTS).filter((x) => state(x)[0] === "need").length;
  const pill = () => `<nav class="navpill" data-c="nav pill">${[["bots", "chat", need], ["conn", "plug"], ["memory", "brain"], ["usage", "gauge"]].map(([k, icn, b]) => `<button data-act="pscreen" data-v="${k}" aria-current="${S.screen === k}" aria-label="${k}">${ic(icn)}${b ? `<span class="badge">${b}</span>` : ""}</button>`).join("")}</nav>`;
  if (S.screen === "bots" && S.phoneChat) {
    const id = S.bot;
    return `<div class="pscreen">${sbar}<div class="ptop float"><button class="fab" data-act="pback" aria-label="Back">${ic("left")}</button><span class="namepill">${av(id, 32, false)}${id}</span><span class="grow"></span>${id === "inbox" ? "" : `<button class="fab" data-act="watch" aria-label="See ${id}'s screen">${ic("monitor")}</button>`}</div>
      <div class="scroll"><div class="chat">${chatFor(id)}</div></div>${composer(id)}</div>${S.take ? takeover(true) : ""}`;
  }
  let title = "Chitti", inner;
  if (S.screen === "conn") { title = "Connections"; inner = connections(); }
  else if (S.screen === "memory") { title = "Memory"; inner = memory(); }
  else if (S.screen === "usage") { title = "Usage"; inner = usage(); }
  else inner = ordered().map((id) => { const [st, line, tm] = state(id); return `<button class="bot" data-act="pbot" data-v="${id}" data-c="bot row">${av(id, 52)}<span class="nm"><b>${id}</b><span class="chip">${BOTS[id].task}</span></span><span class="tm ${st === "need" ? "need" : ""}">${tm}</span><span class="ln">${line}</span></button>`; }).join("");
  inner = inner.replace('<div class="ph1"><h2>', '<div class="ph1"><h2 hidden>');
  const right = S.screen === "bots" ? `<button class="fab" aria-label="Search">${ic("search")}</button><button class="fab" data-act="screen" data-v="new" aria-label="New bot">${ic("plus")}</button>` : "";
  return `<div class="pscreen">${sbar}<div class="ptop">${S.screen === "bots" ? `<span class="plogo">${LOGO}</span>` : ""}<h2>${title}</h2><span class="grow"></span>${right}</div><div class="scroll">${inner}</div>${pill()}</div>${S.screen === "new" ? newBot() : ""}`;
}

/* Render */
const screenKey = () => (S.take ? "take" : S.screen === "bots" ? (S.bot === "school" && S.school === 0 ? "blocked" : "") : S.screen);
function render() {
  const fr = $("#cx-frame"), ph = S.device === "phone", root = $("#cx-root");
  const d = ph ? { cls: "phone", html: phone() } : desktop();
  root.className = `cx ${d.cls}`;
  root.dataset.theme = S.theme;
  root.innerHTML = d.html;
  fr.classList.toggle("is-phone", ph);
  fr.classList.toggle("noting", S.notes);
  document.querySelectorAll("[data-ctl]").forEach((g) => g.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(g.dataset.ctl === "screen" ? screenKey() === x.dataset.v : S[g.dataset.ctl] === x.dataset.v))));
  const nt = $("#notes-toggle"); nt.setAttribute("aria-pressed", String(S.notes)); nt.querySelector("b").textContent = S.notes ? "on: click the mock" : "off";
  root.querySelectorAll(".col > .scroll, .pscreen > .scroll").forEach((sc) => { if (sc.querySelector(".chat")) sc.scrollTop = sc.scrollHeight; });
  pins(); fit(); listNotes();
}
function fit() {
  const fr = $("#cx-frame"), box = $("#cx-box");
  const W = S.device === "phone" ? 390 : 1280, Hh = S.device === "phone" ? 844 : 800;
  const k = Math.min(1, box.clientWidth / W);
  fr.style.width = W + "px"; fr.style.height = Hh + "px"; fr.style.transform = `scale(${k})`;
  box.style.height = Hh * k + "px"; fr.dataset.k = k;
  fr.style.left = Math.max(0, (box.clientWidth - W * k) / 2) + "px";
}

/* Notes: click anything in the mock, then copy them all */
function pins() {
  const fr = $("#cx-frame");
  fr.querySelectorAll(".npin").forEach((n) => n.remove());
  NOTES.forEach((n, i) => {
    if (n.device !== S.device || n.screen !== S.screen || (n.screen === "bots" && n.bot !== S.bot)) return;
    const p = document.createElement("span"); p.className = "npin"; p.textContent = i + 1;
    p.style.left = n.x + "px"; p.style.top = n.y + "px"; p.title = n.text; fr.appendChild(p);
  });
}
function listNotes() {
  const ol = $("#notes-list");
  ol.innerHTML = NOTES.length ? NOTES.map((n, i) => `<li><b>${i + 1}. ${esc(n.where)}</b> <span>(${n.screen === "bots" ? n.bot : n.screen}, ${n.device})</span><br>${esc(n.text)} <button class="lnk" data-del="${i}">Delete</button></li>`).join("") : "<li class='empty'>No notes yet. Turn Notes on, then click anything in the mock.</li>";
}
function openNote(e) {
  const fr = $("#cx-frame"), k = +fr.dataset.k, r = fr.getBoundingClientRect();
  const x = Math.round((e.clientX - r.left) / k), y = Math.round((e.clientY - r.top) / k);
  const t = e.target.closest("[data-c]");
  const where = t ? t.dataset.c : (e.target.textContent || "").trim().slice(0, 40) || "background";
  fr.querySelector(".npop")?.remove();
  const pop = document.createElement("div"); pop.className = "npop";
  pop.style.left = Math.max(8, Math.min(x, (S.device === "phone" ? 390 : 1280) - 308)) + "px"; pop.style.top = Math.min(y + 12, (S.device === "phone" ? 844 : 800) - 170) + "px";
  pop.innerHTML = `<div class="nw">${esc(where)}</div><textarea rows="3" placeholder="What should change?"></textarea><div class="nb"><button data-n="cancel">Cancel</button><button data-n="save" class="pri">Save note</button></div>`;
  fr.appendChild(pop); pop.querySelector("textarea").focus();
  pop.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const a = ev.target.dataset.n; if (!a) return;
    if (a === "save") { const text = pop.querySelector("textarea").value.trim(); if (text) { NOTES.push({ screen: S.screen, device: S.device, bot: S.bot, x, y, where, text }); saveNotes(); } }
    pop.remove(); pins(); listNotes();
  });
}

function act(a, v) {
  switch (a) {
    case "bot": S.screen = "bots"; S.bot = v; S.take = false; S.menu = false; break;
    case "pbot": S.bot = v; S.phoneChat = true; S.menu = false; break;
    case "pback": S.phoneChat = false; S.menu = false; break;
    case "pscreen": S.screen = v; S.phoneChat = false; break;
    case "screen": S.screen = v; S.take = false; S.menu = false; break;
    case "take": S.take = true; S.watch = false; break;
    case "watch": S.take = true; S.watch = true; break;
    case "watch-take": S.watch = false; break;
    case "info": S.info = !S.info; break;
    case "youmenu": S.you = !S.you; break;
    case "close-take": S.take = false; S.watch = false; break;
    case "give": S.take = false; S.tookOver = true; if (S.bot === "school" && S.school === 0) S.school = 1; break;
    case "duo-ok": S.tookOver = false; S.school = 1; break;
    case "submit": S.school = 2; break;
    case "pay": S.paid = true; break;
    case "answer": S.answer = v; break;
    case "conn": S.conn = S.conn === v ? "" : v; break;
    case "mem": S.mem = v; break;
    default: return;
  }
  render();
}

function init() {
  if (matchMedia("(max-width: 700px)").matches) S.device = "phone";
  $("#cx-frame").addEventListener("click", (e) => {
    if (e.target.closest(".npop")) return;
    if (S.notes) { e.preventDefault(); e.stopPropagation(); openNote(e); return; }
    const t = e.target.closest("[data-act]");
    if (e.target.closest("a")) e.preventDefault();
    if (!t) { if (S.you) { S.you = false; render(); } return; }
    if (t.dataset.act !== "youmenu") S.you = false;
    act(t.dataset.act, t.dataset.v);
  }, true);
  document.querySelectorAll("[data-ctl]").forEach((g) => g.addEventListener("click", (e) => {
    const x = e.target.closest("button"); if (!x) return;
    const k = g.dataset.ctl, v = x.dataset.v;
    if (k === "screen") {
      S.take = false; S.watch = false; S.menu = false;
      if (v === "take") { S.screen = "bots"; S.bot = "school"; S.school = 0; S.take = true; S.phoneChat = true; }
      else if (v === "blocked") { S.screen = "bots"; S.bot = "school"; S.school = 0; S.phoneChat = true; }
      else { S.screen = v; S.phoneChat = false; }
    } else S[k] = v;
    render();
  }));
  $("#notes-toggle").addEventListener("click", () => { S.notes = !S.notes; render(); });
  $("#notes-list").addEventListener("click", (e) => { const d = e.target.dataset.del; if (d != null) { NOTES.splice(+d, 1); saveNotes(); render(); } });
  $("#notes-copy").addEventListener("click", async () => {
    const md = NOTES.map((n, i) => `${i + 1}. [${n.screen === "bots" ? n.bot : n.screen}, ${n.device}, ${n.where}] ${n.text}`).join("\n") || "(no notes)";
    try { await navigator.clipboard.writeText(md); $("#notes-copy").textContent = "Copied"; } catch { $("#notes-out").value = md; $("#notes-out").hidden = false; $("#notes-out").select(); }
    setTimeout(() => ($("#notes-copy").textContent = "Copy notes"), 1500);
  });
  $("#notes-reset").addEventListener("click", () => { Object.assign(S, { school: 0, paid: false, answer: null, take: false, tookOver: false, menu: false }); render(); });
  addEventListener("resize", fit);
  $("#cx-frame").addEventListener("pointermove", (e) => {
    for (const a of $("#cx-root").querySelectorAll(".av.blob:not(.done)")) {
      const r = a.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1, m = Math.min(1.1, d / 120);
      const pp = a.querySelector(".pp"); if (pp) pp.style.transform = `translate(${(dx / d * m).toFixed(2)}px,${(dy / d * m).toFixed(2)}px)`;
    }
  });
  render();
}
window.LAB = { S, render };
document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();
})();
