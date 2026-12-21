export type SignInStep = "username" | "password" | "code" | "account";

export type SignInLook = {
  step: SignInStep;
  fillable: boolean;
  page: string;
  sentTo?: string;
};

const SENT_TO = /(?:sent|texted|emailed)[^\n]{0,40}?\bto\s+([^\n]{3,60}?)(?:[.!]?[^\S\n]*$|[.!]\s)/im;

export function sentToOf(text: string): string | undefined {
  return text.match(SENT_TO)?.[1]?.trim();
}

export function inPage(fn: (...args: never[]) => unknown) {
  return `(() => { const signInForm = ${signInForm.toString()}; return (${fn.toString()}); })()`;
}

export function signInForm(accounts: string[]) {
  const local =
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || location.hostname.endsWith(".localhost");
  if (document.readyState === "loading") return "loading" as const;
  if (location.protocol !== "https:" && !(local && location.protocol === "http:")) return null;
  const visible = (element: Element) =>
    element.getClientRects().length > 0 &&
    !element.closest("[inert]") &&
    element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const tokens = (element: Element) => (element.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
  const inputs = [...document.querySelectorAll("input")].filter(
    (input) => visible(input) && !input.disabled && !input.readOnly,
  );
  const textual = (input: HTMLInputElement) => ["text", "email", "tel"].includes(input.type);
  const codes = inputs.filter(
    (input) =>
      input.type !== "password" &&
      (tokens(input).includes("one-time-code") ||
        (input.inputMode === "numeric" && input.maxLength >= 4 && input.maxLength <= 8)),
  );
  const passwords = inputs.filter((input) => input.type === "password");
  let users = inputs.filter(
    (input) =>
      textual(input) && !codes.includes(input) && (tokens(input).includes("username") || input.type === "email"),
  );
  if (!users.length && passwords.length === 1) {
    const password = passwords[0]!;
    users = inputs
      .filter(
        (input) =>
          input.form === password.form &&
          textual(input) &&
          !codes.includes(input) &&
          input.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING,
      )
      .slice(-1);
  }
  const text = document.body?.innerText ?? "";
  const field = codes[0] ?? passwords[0] ?? users[0];
  if (!field) {
    const wanted = accounts.map((account) => account.toLowerCase()).filter(Boolean);
    const choices = [
      ...document.querySelectorAll<HTMLElement>("a,button,[role=button],[role=link],[role=option]"),
    ].filter((element) => {
      const label = (element.innerText ?? "").trim().toLowerCase();
      return (
        visible(element) &&
        label.length <= 200 &&
        wanted.some((account) => label.includes(account)) &&
        !element.matches(":disabled,[aria-disabled=true]")
      );
    });
    const innermost = choices.filter(
      (element) => !choices.some((other) => other !== element && element.contains(other)),
    );
    if (innermost.length !== 1) return null;
    return {
      step: "account" as const,
      fillable: true,
      text: text.slice(0, 4000),
      account: innermost[0]!,
      page: location.href,
    };
  }
  const form = field.form;
  const sameOrigin = (url: string) => {
    const target = new URL(url, location.href);
    return target.origin === location.origin && !target.username && !target.password;
  };
  const fillable =
    passwords.length <= 1 &&
    codes.length <= 1 &&
    users.length <= 1 &&
    !passwords.some((input) => tokens(input).includes("new-password")) &&
    !(passwords.length && codes.length) &&
    !(form && passwords.length && (form.method !== "post" || !sameOrigin(form.action)));
  const step = codes.length ? ("code" as const) : passwords.length ? ("password" as const) : ("username" as const);
  return {
    step,
    fillable,
    text: text.slice(0, 4000),
    page: location.href,
    username: users[0],
    password: passwords[0],
    code: codes[0],
    form,
    last: codes[0] ?? passwords[0] ?? users[0]!,
  };
}

export function chooseAccount(accounts: string[], page: string) {
  const found = signInForm(accounts);
  if (!found || found === "loading" || found.step !== "account" || found.page !== page) return "changed";
  found.account.click();
  return "submitted";
}

export async function submitSignIn(
  values: { username?: string; password?: string; code?: string },
  step: SignInStep,
  page: string,
) {
  const found = signInForm([]);
  if (!found || found === "loading" || found.step !== step || found.page !== page || !found.fillable) return "changed";
  if (found.step === "account") return "changed";
  const set = (input: HTMLInputElement | undefined, value: string | undefined) => {
    if (!input || !value) return;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (step === "code" && !values.code) return "changed";
  if (step === "password" && !values.password) return "changed";
  set(found.username, values.username);
  set(found.password, values.password);
  set(found.code, values.code);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const visible = (element: Element) =>
    element.getClientRects().length > 0 && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const enabled = (element: Element) => !element.matches(":disabled,[aria-disabled=true]");
  const { form, last } = found;
  if (form) {
    const button = [...form.elements].find(
      (element) =>
        (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) &&
        element.type === "submit" &&
        visible(element),
    ) as HTMLElement | undefined;
    if (button && !enabled(button)) return "stuck";
    if (button) button.click();
    else form.requestSubmit();
    return "submitted";
  }
  for (let box = last.parentElement; box; box = box.parentElement) {
    const button = [...box.querySelectorAll<HTMLElement>("button,[role=button],input[type=submit]")].find(
      (element) => visible(element) && last.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    if (!button) continue;
    if (!enabled(button)) return "stuck";
    button.click();
    return "submitted";
  }
  return "stuck";
}
