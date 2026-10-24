import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import type { Cdp } from "./cdp.ts";
import type { ChittiChrome } from "./chittiChrome.ts";
import { hostOf } from "./hosts.logic.ts";
import type { LoginSource } from "./onepassword.ts";
import type { PasskeyStore } from "./passkeys.ts";

const FIND_FIELDS = `(() => {
  const visible = (el) => el && el.offsetParent !== null && !el.disabled;
  const password = [...document.querySelectorAll('input[type="password"]')].find(visible);
  if (!password) return null;
  const inputs = [...(password.form ?? document).querySelectorAll('input')].filter(visible);
  const before = inputs.slice(0, inputs.indexOf(password)).reverse();
  const user = before.find((i) => /^(email|text|tel)$/.test(i.type) || /user|email|login/i.test(i.name + i.id + i.autocomplete));
  const mark = (el, name) => { el.setAttribute('data-chitti', name); return true; };
  if (user) mark(user, 'user');
  mark(password, 'pass');
  return { user: Boolean(user) };
})()`;

async function typeInto(cdp: Cdp, which: "user" | "pass", text: string) {
  await cdp.send("Runtime.evaluate", { expression: `document.querySelector('[data-chitti="${which}"]').focus()` });
  await cdp.send("Input.insertText", { text });
}

export function loginTools(deps: { chrome: ChittiChrome; logins: LoginSource; passkeys: PasskeyStore; log: EventLog }) {
  const open = defineTool({
    name: "open_sign_in",
    description:
      "Open a site's sign-in page in Chitti's own Chrome window on the Mac, with Chitti's passkey ready for that site. Then use fill_login to type the saved password, or let the site use the passkey. You can look at and click that window with computer use.",
    input: z.object({ url: z.string().url() }),
    async run({ url }) {
      const host = hostOf(url);
      if (!host) return "That isn't a web address.";
      const target = await deps.chrome.open(url);
      const cdp = await deps.chrome.connect(target);
      await deps.passkeys.attach(cdp, host);
      const hasPasskey = (await deps.passkeys.sites()).some((s) => host.endsWith(s));
      return `Opened ${host} in Chitti's browser.${hasPasskey ? " Chitti has a passkey for this site; choose the passkey option if the page offers it." : ""}`;
    },
  });

  const fill = defineTool({
    name: "fill_login",
    description:
      "Type Kausthubh's saved username and password for a site into the sign-in form open in Chitti's browser, and submit it. You never see the password. Answers 'filled' or why it failed.",
    input: z.object({ site: z.string().describe("The site's address, e.g. 'moodle.school.edu'") }),
    async run({ site }, { botId }) {
      const host = hostOf(site);
      if (!host) return "failed: that isn't a site address";
      const target = await deps.chrome.pageFor(host);
      if (!target) return `failed: ${host} isn't open in Chitti's browser; call open_sign_in first`;
      const secret = await deps.logins.secretFor(host);
      if (!secret) return `failed: 1Password has no login for ${host}`;
      const cdp = await deps.chrome.connect(target);
      try {
        const found = await cdp.send<{ result: { value: { user: boolean } | null } }>("Runtime.evaluate", {
          expression: FIND_FIELDS,
          returnByValue: true,
        });
        if (!found.result.value) return `failed: no password field on the ${host} page`;
        if (found.result.value.user) await typeInto(cdp, "user", secret.username);
        await typeInto(cdp, "pass", secret.password);
        await cdp.send("Runtime.evaluate", {
          expression: `(() => { const p = document.querySelector('[data-chitti="pass"]'); const f = p.form; if (f) f.requestSubmit(); document.querySelectorAll('[data-chitti]').forEach((el) => el.removeAttribute('data-chitti')); })()`,
        });
        deps.log.append({
          type: "tool.used",
          use: {
            id: crypto.randomUUID(),
            botId,
            app: "1password",
            tool: `fill_login ${host}`,
            outcome: "allowed",
            at: Date.now(),
          },
        });
        return found.result.value.user ? "filled" : "filled (password only; the page had no username field)";
      } finally {
        cdp.close();
      }
    },
  });

  return [open, fill];
}
