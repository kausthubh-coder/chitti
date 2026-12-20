export type LoginFields = { password: boolean; username: boolean; code: boolean };

export type LoginPage = LoginFields & {
  login: boolean;
  sms: boolean;
  phone: boolean;
  number?: string;
  sentTo?: string;
  destinations?: { login: string | null; code: string | null };
};

const PHONE =
  /approve.*phone|approve sign.?in request|check your phone|check for a duo push|duo push|number match|tap yes|enter the number shown/i;
const NUMBER = /(?:enter|type|match)[^\d]{0,8}(?:the )?number[^\d]{0,40}\b(\d{2,3})\b/i;
const SENT_TO = /(?:sent|texted)[^\n]{0,20}?\bto\s+([^\n]{3,40}?)(?:[.!]|$)/im;

export function readLoginPage(fields: LoginFields, text: string): LoginPage {
  const number = text.match(NUMBER)?.[1];
  const recipient = text.match(SENT_TO)?.[1];
  const sentTo = fields.code ? recipient?.match(/^[•*xX][•*xX -]+\d{2,4}$/)?.[0] : recipient;
  return {
    ...fields,
    login: fields.password || fields.username,
    sms: /text message|\bsms\b|texted/i.test(text),
    phone: !fields.code && PHONE.test(text),
    ...(number ? { number } : {}),
    ...(sentTo ? { sentTo } : {}),
  };
}

export function signInTarget(kind: "login" | "code", documentId: string) {
  const local =
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || location.hostname.endsWith(".localhost");
  if (window !== window.top || (location.protocol !== "https:" && !(local && location.protocol === "http:")))
    return null;
  const visible = (element: Element) =>
    element.getClientRects().length &&
    !element.closest("[inert]") &&
    element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const inputs = [...document.querySelectorAll("input")].filter(
    (input) => visible(input) && !input.matches(":disabled") && !input.readOnly,
  );
  const codes = inputs.filter(
    (input) =>
      input.autocomplete === "one-time-code" ||
      /otp|verification.?code|passcode|sms.?code/i.test(`${input.name} ${input.id}`),
  );
  const passwords = inputs.filter((input) => input.type === "password" && !codes.includes(input));
  const users = inputs.filter(
    (input) =>
      !codes.includes(input) &&
      (input.type === "email" ||
        (["text", "tel"].includes(input.type) &&
          (input.autocomplete === "username" || /user|loginfmt|email|\blogin\b/i.test(`${input.name} ${input.id}`)))),
  );
  if (passwords.length > 1 || codes.length > 1 || (passwords.length && codes.length)) return null;
  const password = passwords[0];
  if (password?.autocomplete === "new-password") return null;
  if (kind === "login" && (codes.length || (!password && users.length !== 1))) return null;
  const field = kind === "code" ? codes[0] : (password ?? users[0]);
  if (!field) return null;
  const form = field.form;
  const controls = form ? [...form.elements] : inputs.filter((input) => !input.form);
  if (controls.some((e) => e.getAttribute("autocomplete")?.includes("cc-"))) return null;
  const sameOrigin = (url: string) => {
    const target = new URL(url, location.href);
    return target.origin === location.origin && !target.username && !target.password;
  };
  if (
    form &&
    (form.method !== "post" ||
      !sameOrigin(form.action) ||
      controls.some(
        (e) =>
          (e instanceof HTMLButtonElement || e instanceof HTMLInputElement) &&
          ((e.hasAttribute("formaction") && !sameOrigin(e.formAction)) ||
            (e.hasAttribute("formmethod") && e.formMethod !== "post")),
      ))
  )
    return null;
  const submitters = form
    ? controls.filter(
        (e): e is HTMLButtonElement | HTMLInputElement =>
          (e instanceof HTMLButtonElement || e instanceof HTMLInputElement) && e.type === "submit" && !!visible(e),
      )
    : [...document.querySelectorAll<HTMLElement>("button,[role=button]")].filter(
        (e) =>
          !e.closest("form") &&
          !(e instanceof HTMLButtonElement && e.form) &&
          visible(e) &&
          /^(next|continue|sign in|log in|verify|submit)$/i.test(e.textContent?.trim() ?? ""),
      );
  if (submitters.length !== 1) return null;
  const submit = submitters[0]!;
  const caption = (
    submit instanceof HTMLInputElement ? submit.value : submit.textContent || submit.getAttribute("aria-label") || ""
  ).trim();
  if (
    !/^(sign[ -]?in|log[ -]?in|next|continue|verify( code)?|submit( code)?|confirm code|authenticate)$/i.test(caption)
  )
    return null;
  if (
    kind === "login" &&
    !password &&
    field.autocomplete !== "username" &&
    !/username|loginfmt/i.test(`${field.name} ${field.id}`) &&
    !/^(sign[ -]?in|log[ -]?in|authenticate)$/i.test(caption)
  )
    return null;
  const names = users.filter((input) => input.form === form);
  if (names.length > 1) return null;
  const username = names[0];
  const identity = (input?: HTMLInputElement) => input && [input.name, input.id, input.type, input.autocomplete];
  const destination = JSON.stringify([
    documentId,
    performance.timeOrigin,
    location.href,
    form?.action,
    form?.method,
    form?.id,
    kind,
    identity(field),
    identity(username),
    caption,
    submit.id,
    submit.getAttribute("name"),
    submit.getAttribute("formaction"),
    submit.getAttribute("formmethod"),
  ]);
  return { field, username, password, form, submit, destination };
}
