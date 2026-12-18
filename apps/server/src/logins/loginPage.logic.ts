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
  const sentTo = text.match(SENT_TO)?.[1];
  return {
    ...fields,
    login: fields.password || fields.username,
    sms: /text message|\bsms\b|texted/i.test(text),
    phone: !fields.code && PHONE.test(text),
    ...(number ? { number } : {}),
    ...(sentTo ? { sentTo } : {}),
  };
}

export function signInField(kind: "login" | "code"): HTMLInputElement | null {
  const inputs = [...document.querySelectorAll("input")].filter(
    (field) => field.getClientRects().length && !field.disabled && !field.readOnly,
  );
  const field =
    kind === "code"
      ? inputs.find(
          (input) =>
            input.autocomplete === "one-time-code" ||
            /otp|verification.?code|passcode|sms.?code/i.test(`${input.name} ${input.id}`),
        )
      : (inputs.find((input) => input.type === "password") ??
        inputs.find(
          (input) =>
            input.type === "email" ||
            input.autocomplete === "username" ||
            /user|loginfmt|j_username/i.test(`${input.name} ${input.id}`),
        ));
  return field ?? null;
}

export function signInDestination(field: HTMLInputElement | null): string | null {
  if (!field) return null;
  const form = field.form;
  const submit = form
    ? Array.from(form.elements).find(
        (button) =>
          (button instanceof HTMLButtonElement || button instanceof HTMLInputElement) &&
          button.type === "submit" &&
          button.getClientRects().length,
      )
    : [...document.querySelectorAll<HTMLElement>("button,[role=button]")].find(
        (button) =>
          button.getClientRects().length &&
          !button.closest("form") &&
          /^(next|continue|sign in|log in|verify|submit)$/i.test(button.textContent?.trim() ?? ""),
      );
  return JSON.stringify([
    location.href,
    form?.action,
    form?.method,
    field.name,
    field.id,
    field.type,
    submit?.getAttribute("name"),
    submit?.getAttribute("formaction"),
    submit?.getAttribute("formmethod"),
  ]);
}
