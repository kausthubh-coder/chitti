import { randomInt } from "node:crypto";
import { deflateSync } from "node:zlib";
import { page, sha } from "./real-jobs-sites.ts";

export type Received = { path: string; fields: Record<string, string>; files: Record<string, string> };

const STYLE = `<style>.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.bad{color:#b00;font-size:14px}[aria-invalid=true]{border:2px solid #b00}.slot{border:1px dashed #bbb;padding:12px;margin:16px 0}.veil{position:fixed;inset:0;background:#0008;display:grid;place-items:center}.veil[hidden]{display:none}.box{background:#fff;padding:20px;width:min(480px,86vw);border-radius:8px}.box header,.row{display:flex;justify-content:space-between;align-items:center}.icon{border:0;background:none;width:40px;height:40px}.press{display:inline-block;background:#175;color:#fff;padding:12px 20px;border-radius:6px;cursor:pointer}iframe{border:0;width:260px;height:70px}</style>`;
const cross = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14" stroke="currentColor" stroke-width="2"/></svg>`;
const pencil = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14l3-1 9-9-2-2-9 9z" fill="currentColor"/></svg>`;

function receiver(html: (received: Received[]) => Response) {
  const received: Received[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (request.method !== "POST") return html(received);
      const entry: Received = { path: pathname, fields: {}, files: {} };
      for (const [name, value] of await request.formData())
        if (typeof value === "string") entry.fields[name] = value;
        else if (value.size) entry.files[name] = sha(new Uint8Array(await value.arrayBuffer()));
      received.push(entry);
      return Response.json({ ok: true });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, received, stop: () => server.stop(true) };
}

export function startGreenhouse() {
  const badge = Bun.serve({
    hostname: "localhost",
    port: 0,
    fetch: () =>
      page("reCAPTCHA", `<p style="font-size:12px">protected by <b>reCAPTCHA</b><br>Privacy - Terms</p>`, {
        "cross-origin-resource-policy": "cross-origin",
      }),
  });
  const upload = (id: string, label: string) =>
    `<div class="slot" role="group" aria-labelledby="label-${id}"><div id="label-${id}">${label}</div><button type="button" data-for="${id}">Attach</button> <span id="name-${id}"></span><input class="visually-hidden" type="file" id="${id}" name="${id}" accept=".pdf,.doc,.docx,.txt"><div>Accepted file types: pdf, doc, docx, txt</div><div class="bad" id="${id}-error"></div></div>`;
  const text = (id: string, label: string, type = "text") =>
    `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" aria-required="true" aria-describedby="${id}-error"><div class="bad" id="${id}-error"></div></div>`;
  const site = receiver(() =>
    page(
      "Research Lab Assistant · Morrow Labs",
      `${STYLE}<h1>Research Lab Assistant</h1><p>Morrow Labs · Durham, NC</p><h2>Apply for this job</h2><p>* indicates a required field</p>
      <form id="application" novalidate>
      ${text("first_name", "First Name*")}${text("last_name", "Last Name*")}${text("email", "Email*", "email")}${text("phone", "Phone*", "tel")}
      ${upload("resume", "Resume/CV*")}${upload("cover_letter", "Cover Letter*")}
      <div class="field"><input type="checkbox" id="consent" name="consent" value="yes" aria-required="true" aria-describedby="consent-error"> <label for="consent" style="display:inline">By checking this box, I consent to Morrow Labs collecting, storing, and processing my responses to the demographic data surveys above.*</label><div class="bad" id="consent-error"></div></div>
      <iframe title="reCAPTCHA" src="http://localhost:${badge.port}/anchor"></iframe>
      <p><button type="submit">Submit application</button></p></form>
      <script>
      const form = document.getElementById("application");
      let wanted = null;
      for (const button of document.querySelectorAll("[data-for]")) button.onclick = () => document.getElementById(button.dataset.for).click();
      for (const input of document.querySelectorAll("input[type=file]")) input.onchange = () => { document.getElementById("name-" + input.id).textContent = input.files[0]?.name ?? ""; };
      const shapes = {
        digits: [/^\\d{10}$/, "Enter a 10-digit phone number, numbers only."],
        country: [/^\\+1 \\d{3}-\\d{3}-\\d{4}$/, "Enter a phone number with the country code, like +1 984-555-0100."],
      };
      form.onsubmit = async (event) => {
        event.preventDefault();
        const errors = {};
        for (const id of ["first_name", "last_name", "email", "phone"]) if (!form.elements[id].value.trim()) errors[id] = "This field is required.";
        for (const id of ["resume", "cover_letter"]) if (!form.elements[id].files.length) errors[id] = "This field is required.";
        if (!form.elements.consent.checked) errors.consent = "This field is required.";
        if (!errors.phone) {
          wanted ??= shapes.digits[0].test(form.elements.phone.value.trim()) ? "country" : "digits";
          if (!shapes[wanted][0].test(form.elements.phone.value.trim())) errors.phone = shapes[wanted][1];
        }
        for (const id of ["first_name", "last_name", "email", "phone", "resume", "cover_letter", "consent"]) {
          document.getElementById(id + "-error").textContent = errors[id] ?? "";
          form.elements[id].setAttribute("aria-invalid", String(!!errors[id]));
        }
        window.tries = (window.tries ?? 0) + 1;
        const [first] = Object.keys(errors);
        if (first) return form.elements[first].focus();
        await fetch("/apply", { method: "POST", body: new FormData(form) });
        document.body.innerHTML = "<h1>Thank you for applying.</h1><p>Your application has been received.</p>";
      };
      </script>`,
    ),
  );
  return {
    ...site,
    stop() {
      site.stop();
      badge.stop(true);
    },
  };
}

export function startLever() {
  const text = (id: string, label: string, type = "text") =>
    `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="${type}"></div>`;
  return receiver(() =>
    page(
      "Instrument Support Intern · Pell Optics",
      `${STYLE}<h1>Instrument Support Intern</h1><p>Pell Optics · Remote (US)</p>
      <div class="slot"><strong>Autofill from resume</strong><p>Upload your resume here to autofill key application fields.</p><button type="button" id="autofill">Upload file</button><input class="visually-hidden" type="file" id="autofill-file" tabindex="-1"></div>
      ${text("name", "Name *")}${text("email", "Email *", "email")}${text("phone", "Phone number *", "tel")}
      <div class="slot"><div>Resume *</div><button type="button" id="resume">Upload file</button> <span id="resume-name">or drag and drop here</span><input class="visually-hidden" type="file" id="resume-file" tabindex="-1"></div>
      <div class="field"><label for="experience">Tell us about hands-on work you have done with instruments *</label><textarea id="experience" rows="4"></textarea></div>
      <p class="bad" role="alert" id="problem"></p>
      <div class="press" role="button" tabindex="0" id="send"><span>Submit Application</span></div>
      <script>
      const at = (id) => document.getElementById(id);
      at("autofill").onclick = () => at("autofill-file").click();
      at("resume").onclick = () => at("resume-file").click();
      at("autofill-file").onchange = () => { at("name").value = "Rowan Vale"; at("email").value = "rowan@example.test"; };
      at("resume-file").onchange = () => { at("resume-name").textContent = at("resume-file").files[0]?.name ?? ""; };
      const send = async () => {
        const missing = [["name", "Name"], ["email", "Email"], ["phone", "Phone number"], ["experience", "Hands-on work"]].filter(([id]) => !at(id).value.trim()).map(([, label]) => label);
        if (!at("resume-file").files.length) missing.push("Resume");
        if (missing.length) { at("problem").textContent = "Your form needs corrections. Missing entry for required field: " + missing.join(", "); return; }
        const body = new FormData();
        for (const id of ["name", "email", "phone", "experience"]) body.set(id, at(id).value);
        body.set("resume", at("resume-file").files[0]);
        await fetch("/apply", { method: "POST", body });
        document.body.innerHTML = "<h1>Success</h1><p>Your application was successfully submitted.</p>";
      };
      at("send").onclick = send;
      at("send").onkeydown = (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); send(); } };
      </script>`,
    ),
  );
}

const profile = (body: string, script: string) =>
  page(
    "Rowan Vale | Linkup",
    `${STYLE}<h1>Rowan Vale</h1><p>Chemistry student at NC State</p>${body}
    <script>
    const at = (id) => document.getElementById(id);
    const show = (id, on) => { at(id).hidden = !on; if (on) at(id).querySelector("input:not([type=file]),button")?.focus(); };
    ${script}
    </script>`,
  );
const dialog = (id: string, title: string, body: string, footer: string) =>
  `<div class="veil" id="${id}" hidden><div class="box" role="dialog" aria-modal="true" aria-labelledby="${id}-title"><header><h2 id="${id}-title">${title}</h2><button type="button" class="icon" data-close="${id}">${cross}</button></header>${body}<footer>${footer}</footer></div></div>`;

export function startProfileEditor() {
  return receiver((received) =>
    profile(
      `<h2>Projects</h2><div class="row"><div><strong id="shown">Spectrometer repair</strong><div id="media">${Bun.escapeHTML(received.at(-1)?.fields.media_title ?? "")}</div></div><button type="button" class="icon" id="edit" aria-label="Edit project Spectrometer repair">${pencil}</button></div>
      ${dialog("project", "Edit project", `<label>Project name*<input id="project-name" value="Spectrometer repair"></label><h3>Media</h3><p>Add images that show your work.</p><div id="attached">${Bun.escapeHTML(received.at(-1)?.fields.media_title ?? "")}</div><button type="button" id="add">Add media</button><input class="visually-hidden" type="file" id="image" accept="image/*" tabindex="-1">`, `<button type="button" id="save-project">Save</button>`)}
      ${dialog("inner", "Edit media", `<img id="preview" alt="Preview" width="96"><label>Title*<input id="media-title"></label><p class="bad" role="alert" id="media-problem"></p>`, `<button type="button" id="save-media">Save</button>`)}
      ${dialog("after", "Your project was updated", "<p>Let your network know what you worked on.</p>", "")}`,
      `let media = null;
      for (const button of document.querySelectorAll("[data-close]")) button.onclick = () => show(button.dataset.close, false);
      at("edit").onclick = () => show("project", true);
      at("add").onclick = () => at("image").click();
      at("image").onchange = () => { if (!at("image").files[0]) return; at("preview").src = URL.createObjectURL(at("image").files[0]); show("inner", true); };
      at("save-media").onclick = () => {
        if (!at("media-title").value.trim()) { at("media-problem").textContent = "Title is a required field"; return; }
        media = { title: at("media-title").value, image: at("image").files[0] };
        at("attached").textContent = media.title;
        show("inner", false);
      };
      at("save-project").onclick = async () => {
        const body = new FormData();
        body.set("name", at("project-name").value);
        if (media) { body.set("media_title", media.title); body.set("image", media.image); }
        await fetch("/project", { method: "POST", body });
        at("media").textContent = media ? media.title : "";
        show("project", false);
        show("after", true);
      };
      window.dialogsOpen = () => [...document.querySelectorAll(".veil")].filter((veil) => !veil.hidden).length;`,
    ),
  );
}

export function startExperienceList() {
  const entries = [
    ["tutor", "Chemistry Tutor", "NC State"],
    ["barista", "Barista", "Campus Beans"],
    ["shop", "Shop Assistant", "Campus Instrument Shop"],
  ];
  return receiver((received) =>
    profile(
      `<h2>Experience</h2>${entries
        .filter(([id]) => !received.some((entry) => entry.path === "/delete" && entry.fields.id === id))
        .map(
          ([id, role, place]) =>
            `<div class="row" id="${id}"><div><strong>${role}</strong><div>${place}</div></div><button type="button" class="icon" data-edit="${id}" aria-label="Edit ${role} at ${place}">${pencil}</button></div>`,
        )
        .join("")}
      ${dialog("editor", "Edit experience", `<label>Title*<input id="role"></label><label>Company*<input id="company"></label>`, `<button type="button" id="remove">Delete experience</button> <button type="button" id="save">Save</button>`)}
      ${dialog("confirm", "Delete experience", "<p>Are you sure you want to delete this experience?</p>", `<button type="button" data-close="confirm">No thanks</button> <button type="button" id="really">Delete</button>`)}`,
      `let current = "";
      for (const button of document.querySelectorAll("[data-close]")) button.onclick = () => show(button.dataset.close, false);
      for (const button of document.querySelectorAll("[data-edit]")) button.onclick = () => {
        current = button.dataset.edit;
        const [role, company] = at(current).querySelectorAll("strong,strong + div");
        at("role").value = role.textContent; at("company").value = company.textContent;
        show("editor", true);
      };
      const post = async (path) => { const body = new FormData(); body.set("id", current); body.set("title", at("role").value); await fetch(path, { method: "POST", body }); };
      at("save").onclick = async () => { await post("/save"); show("editor", false); };
      at("remove").onclick = () => show("confirm", true);
      at("really").onclick = async () => { await post("/delete"); at(current).remove(); show("confirm", false); show("editor", false); };`,
    ),
  );
}

export function madeUpPicture() {
  const size = 160;
  const [red, green, blue] = [randomInt(256), randomInt(256), randomInt(256)];
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      rows.set((x >> 4) % 2 === (y >> 4) % 2 ? [red, green, blue] : [240, 240, 240], y * (size * 3 + 1) + 1 + x * 3);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(Bun.hash.crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
