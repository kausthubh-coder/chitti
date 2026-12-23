import { addressOf } from "@chitti/core/jobSites.logic";
import { type ApprovalCard, CHAT_ORIGIN, type RunOrigin, type SignUpState } from "@chitti/core/protocol";
import { type Act, loginAccessFor } from "@chitti/core/rules.logic";
import { z } from "zod";
import type { Permissions } from "../approvals/permissions.ts";
import { CARD_WAIT_MS, type Cards, UNANSWERED } from "../cards/cards.ts";
import { actionDigest, claimApproval } from "../cards/execution.ts";
import type { Accounts } from "../connections/accounts.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool, type ToolContext } from "../tools/gateway.ts";
import { BOT_CHECK, DECLINED, type FormTool, LoginRevoked, type StepInput } from "./formStep.ts";
import { accountAt, matchesHost } from "./hosts.logic.ts";
import { newPassword, SHORTEST } from "./newPassword.logic.ts";
import { type LoginItem, type Vault, VaultProblem } from "./vault.ts";

const ONE_SIGN_UP_MS = 10 * 60_000;
const NO_EMPLOYER =
  "Nothing was typed: many employers share this address, and Chitti can't tell which one this page is for. Open the sign-up page from the job posting again, then call create_account.";
const HE_SAID_NO =
  "Kausthubh said no to a new account here. Stop this step, say in one line what stays open, and go on with everything else. Don't ask again unless he brings it up.";
const IF_REJECTED =
  "If it says what is wrong, fix that and call create_account again: Chitti keeps the same saved login. If it says an account already exists, call sign_in; if that is rejected too, he has an account from before, so use sign_in with ask_him. Then the login Chitti just saved has the wrong password: say so in your last message, so he can fix it in 1Password. If it wants a code, name its field in sign_in.";

const alreadySaved = (account: string) =>
  `Nothing was typed: a login for ${account} is already saved. Open the site's sign-in form and call sign_in; don't make a second account.`;

export function createAccountTool(deps: {
  log: EventLog;
  cards: Cards;
  vault: Vault;
  permissions: Permissions;
  accounts: Accounts | null;
  onForm: (input: StepInput, context: ToolContext, tool: FormTool) => Promise<string>;
  used: (botId: string, host: string, tool: string) => void;
}) {
  const { log, cards, vault, permissions } = deps;
  const said = new Map<string, number>();

  const signUp = (botId: string, account: string, state: SignUpState) =>
    log.append({ type: "signUp.changed", botId, account, state });

  async function isHis(email: string, logins: LoginItem[], signal: AbortSignal) {
    const mailboxes = (await deps.accounts?.connections(["gmail"], signal).catch(() => [])) ?? [];
    return [...logins.map(({ account }) => account), ...mailboxes.map(({ identityLabel }) => identityLabel)].some(
      (known) => known?.toLowerCase() === email.toLowerCase(),
    );
  }

  async function mayCreate(
    botId: string,
    account: string,
    host: string,
    email: string,
    known: boolean,
    reason: string | undefined,
    origin: RunOrigin,
    signal: AbortSignal,
  ): Promise<string | (() => boolean)> {
    const switchedOn = () => log.state().bots[botId]?.bot.screenAccess?.jobAccounts !== false;
    const act = (): Act => ({
      botId,
      kinds: ["account"],
      place: { site: `https://${host}` },
      origin,
      jobAccounts: known && switchedOn(),
    });
    const shown: ApprovalCard = {
      type: "approval",
      action: "other",
      origin,
      title: `Create an account on ${host}?`,
      rows: [
        ["Email", email],
        ["Password", "Chitti makes it and saves it in your 1Password"],
      ],
      ...(reason ? { goal: reason } : {}),
      confirm: "Create account",
      decline: "Don't",
    };
    const ruling = await permissions.check(act(), shown, shown, signal);
    if (ruling.says === "never") return permissions.refusal(ruling.rule, `create accounts on ${host}`);
    if (ruling.says === "does") return () => ruling.again() !== "never" && switchedOn();
    const key = `${botId}:${account}:${email.toLowerCase()}`;
    const stillYes = () => (said.get(key) ?? 0) > Date.now() && permissions.now(act()).says !== "never";
    if (stillYes()) return stillYes;
    const refusal = cards.refusal(botId, ({ card }) => card.type === "approval" && card.title === shown.title);
    if (refusal === "closed") return HE_SAID_NO;
    if (refusal) return UNANSWERED;
    const id = crypto.randomUUID();
    const digest = actionDigest({ tool: "create_account", account, email });
    const execution = { digest, expiresAt: Date.now() + CARD_WAIT_MS };
    const answer = await cards.ask(botId, { ...shown, execution }, signal, null, id);
    if (!answer) return UNANSWERED;
    if (answer.type !== "approve") return HE_SAID_NO;
    const { previous } = claimApproval(log, botId, id, digest, (given) => given?.type === "approve");
    if (previous) return HE_SAID_NO;
    log.finishApproval(id, "New account allowed.", null);
    said.set(key, Date.now() + ONE_SIGN_UP_MS);
    return stillYes;
  }

  return defineTool({
    name: "create_account",
    description:
      "Create the account a site asks for, on the sign-up page open in your Chitti Chrome. Call it first with only the site and email: it lists the fields and buttons with refs. Fill in everything else yourself first, such as the name, a second email field and the tick box for the site's ordinary sign-up terms. Then name the password field, its repeat field and the button. Chitti makes the password, saves it in his 1Password, types it and presses the button. You never see it. On known job application sites it goes ahead when he lets you; anywhere else it asks him on a card first, so no confirm_action. If a login is already saved for that employer, it tells you to sign in instead.",
    input: z.object({
      site: z.string().max(2048).describe("The sign-up page's full address, or its exact host"),
      email: z.string().trim().toLowerCase().email().max(254).describe("His address for these applications"),
      reason: z.string().max(200).optional().describe("The task goal for his card, e.g. 'Apply to Halden for Mira.'"),
      fields: z
        .object({
          email: z.string().max(40).optional().describe("The email or username field, when it is on this page"),
          password: z.string().max(40),
          repeat: z.string().max(40).optional().describe("The field that asks for the password again"),
          submit: z.string().max(40).optional().describe("The button that creates the account"),
        })
        .optional()
        .describe("Refs from the last result"),
    }),
    run({ site, email, reason, fields }, context) {
      const { botId, origin = CHAT_ORIGIN } = context;
      const step = fields && {
        username: fields.email,
        password: fields.password,
        repeat: fields.repeat,
        submit: fields.submit,
      };
      return deps.onForm({ site, fields: step }, context, {
        nothingHere: (host) =>
          `No form on ${host} yet. Press Create account or Sign up yourself, then call create_account again.`,
        retry: "create_account",
        async fill({ tab, page, host, found: seen, signal, permitted, ...form }) {
          const account = accountAt(await tab.addresses(seen.password!));
          if (!account) return NO_EMPLOYER;
          form.at("vault");
          const logins = (await vault.list(true)).filter(({ category }) => category === "LOGIN");
          const here = (item: LoginItem) =>
            account === host ? item.hosts.some((h) => matchesHost(h, host)) : item.accounts.includes(account);
          const saved = logins.filter(here);
          let login = saved.find((item) => item.account?.toLowerCase() === email);
          if (saved.length && (!login || log.state().signUps[account] !== "open")) return alreadySaved(account);
          if (login && loginAccessFor(log.state(), botId, login.id) === "never") return DECLINED;
          const known = await isHis(email, logins, signal);
          const allowed = await mayCreate(botId, account, host, email, known, reason, origin, signal);
          permitted();
          if (typeof allowed === "string") return allowed;
          const check = () => {
            form.check();
            if (!allowed()) throw new LoginRevoked();
          };
          check();
          if (!login) {
            const rules = await tab.passwordRules(seen.password!);
            if (rules.length < SHORTEST)
              return `Nothing was typed: this site allows only ${rules.length} characters, too few for a safe password. Call need_you so he can decide.`;
            signUp(botId, account, "open");
            try {
              const entry = { username: email, password: newPassword(rules), authenticator: "" };
              const { id, created } = await vault.save(addressOf(account), entry, check);
              if (!created) return alreadySaved(account);
              login = (await vault.list(true)).find((item) => item.id === id);
              if (!login) throw new VaultProblem("unreachable");
            } catch (error) {
              if (!(error instanceof VaultProblem)) {
                signUp(botId, account, "dropped");
                throw error;
              }
              if (error.reason !== "unreachable") signUp(botId, account, "dropped");
              return `${error.message} No account was made and nothing was typed. Tell him that in one line, and go on with everything else.`;
            }
          }
          if (loginAccessFor(log.state(), botId, login.id) !== "allow")
            log.append({ type: "login.access", botId, login: login.id, access: "allow" });
          form.use(login);
          check();
          const found = await form.locate();
          if (!found || found.password!.host !== host) return await form.changed();
          form.at("fill");
          const before = await tab.read();
          const heFinishes = page.botCheck || before.botCheck;
          const { submit: _, ...withoutButton } = found;
          const names = found.username ? (["username", "password"] as const) : (["password"] as const);
          const result = await vault.fill(host, login, [...names], (values) =>
            tab.fill(host, values, heFinishes ? withoutButton : found),
          );
          if (result === "changed" || result === "no-code") return await form.changed();
          deps.used(botId, host, "create_account");
          if (heFinishes)
            return `Chitti saved the new login for ${email} and typed it, but didn't press the button. ${BOT_CHECK} In reason, ask him to pass the check and press the button that creates the account.`;
          return await form.shown(`the new login for ${email}, saved in his 1Password`, result, before, IF_REJECTED);
        },
      });
    },
  });
}
