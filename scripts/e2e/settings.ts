import assert from "node:assert/strict";
import { join } from "node:path";
import { saysFor } from "@chitti/core/rules.logic";
import { labComposio } from "../../apps/server/src/connections/labComposio.ts";
import { labVault } from "../../apps/server/src/logins/fakeOp.ts";
import { passkeyStore } from "../../apps/server/src/logins/passkeys.ts";
import { checkChat } from "./chat-fixture.ts";
import { seedSignIns } from "./signIns.fixture.ts";

const PROVIDER = "https://connect.example.test/authorize/**";

await checkChat(
  "settings",
  async ({ chitti, home, page, base, shot, touch }) => {
    const { log } = chitti;
    const context = page.context();
    await context.route(PROVIDER, (route) => route.fulfill({ contentType: "text/html", body: "<h1>Lab sign-in</h1>" }));
    const passkeys = passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7));
    await seedSignIns(home, passkeys);
    const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
    const dialog = page.getByRole("dialog");
    const alert = page.getByRole("alertdialog");
    const api = async (path: string) => (await fetch(`${base}${path}`)).json();
    const saved = async (check: () => unknown) => {
      for (const end = Date.now() + 5000; ; ) {
        try {
          return await check();
        } catch (error) {
          if (Date.now() > end) throw error;
          await page.waitForTimeout(50);
        }
      }
    };
    const account = async (app: string, name: string) =>
      (await api("/api/connections")).apps
        .find((a: { key: string }) => a.key === app)
        ?.accounts.find((a: { name: string }) => a.name === name);
    const uses = (id: string, app: string) =>
      log.state().bots[id]!.bot.apps.some((key) => key === app || key.startsWith(`${app}/`));

    await page.goto(`${base}/settings`);
    await button(/^Accounts and plugins/).waitFor();
    await shot("settings");
    const loud = page.getByRole("switch", { name: /^Notifications/ });
    await loud.click();
    await saved(() => assert.equal(log.state().notificationsOff, true));
    await loud.click();
    await saved(() => assert.equal(log.state().notificationsOff, false));
    for (const [row, path] of [
      [/^Mac|Your Mac/, "devices"],
      [/^Passwords/, "passwords"],
      [/^Routines/, "routines"],
      [/^Usage/, "usage"],
      [/^History/, "history"],
      [/^Calls/, "calls"],
    ] as const) {
      await button(row).first().click();
      await page.waitForURL(`${base}/${path}`);
      await page.waitForTimeout(150);
      await shot(path);
      await page.goto(`${base}/settings`);
    }

    await page.goto(`${base}/routines`);
    const cleanup = page.getByRole("switch", { name: "Morning cleanup, inbox" });
    const runs = () => Object.values(log.state().routines).find(({ title }) => title === "Morning cleanup")!.enabled;
    await cleanup.click();
    await saved(() => assert.equal(runs(), false));
    await page.getByRole("region", { name: "Paused" }).getByText("Morning cleanup").waitFor();
    await cleanup.click();
    await saved(() => assert.equal(runs(), true));
    const troubled = page.getByRole("region", { name: "Needs a look" });
    await troubled.getByRole("button").first().getByText("Moodle's sign-in page didn't load.").waitFor();
    await troubled.getByRole("button", { name: /^Check Moodle/ }).click();
    await button("Run now").waitFor();
    await shot("routine");
    await button("Back").click();
    await page.waitForURL(`${base}/routines`);

    await page.goto(`${base}/accounts`);
    await button("Add an app").click();
    await dialog.getByRole("searchbox", { name: "Search apps" }).fill("cloud");
    await dialog.getByRole("button", { name: "Add Cloudflare", exact: true }).click();
    const popup = context.waitForEvent("page");
    await dialog.getByRole("button", { name: "Sign in to Cloudflare", exact: true }).click();
    const signIn = await popup;
    await signIn.waitForURL(PROVIDER);
    assert.equal(await signIn.evaluate(() => window.opener), null);
    await signIn.close();
    await page.getByRole("dialog", { name: "Cloudflare is connected" }).waitFor();
    assert.equal(uses("research", "cf"), false);
    await dialog.getByRole("switch", { name: /research/ }).click();
    await saved(() => assert(uses("research", "cf")));
    await shot("connected");
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    assert.equal((await account("cf", "main")).health, "working");

    await page.goto(`${base}/accounts/${encodeURIComponent("cf/main")}`);
    await button("Remove from Chitti").click();
    await shot("remove");
    await alert.getByRole("button", { name: "Remove", exact: true }).click();
    await page.waitForURL(`${base}/accounts`);
    assert.equal(await account("cf", "main"), undefined);
    assert.equal(uses("research", "cf"), false);

    const gmail = page.locator(".gcard > *").filter({ hasText: "Gmail · School" }).last();
    const again = gmail.getByRole("button", { name: "Sign in", exact: true });
    const held = Promise.withResolvers<import("playwright-core").Route>();
    await context.route("**/api/connections/accounts", (route) => held.resolve(route), { times: 1 });
    const blank = context.waitForEvent("page");
    await again.click();
    const opening = await blank;
    const request = await held.promise;
    assert.deepEqual(request.request().postDataJSON(), { app: "gmail", reconnect: "school" });
    const closed = opening.isClosed() ? null : opening.waitForEvent("close");
    await gmail.getByRole("button", { name: "Cancel", exact: true }).click();
    await closed;
    await request.fulfill({ json: { error: "Too late." } }).catch(() => undefined);
    await again.waitFor();
    assert.equal(await page.getByText("Too late.").count(), 0);
    await page.evaluate(() => {
      const { open } = window;
      window.open = () => {
        window.open = open;
        return null;
      };
    });
    await again.click();
    await gmail.getByText(/Allow pop-ups/).waitFor();
    const second = context.waitForEvent("page");
    await again.click();
    const tab = await second;
    await tab.waitForURL(PROVIDER);
    await tab.close();
    await saved(async () => assert.equal((await account("gmail", "school")).health, "working"));
    await saved(async () => assert.equal(await page.getByText("Google signed Chitti out.").count(), 0));

    await page.goto(`${base}/accounts/plugin.t3`);
    const school = page.getByRole("switch", { name: /school/ });
    await school.click();
    await saved(() => assert(uses("school", "plugin.t3")));
    assert.equal(log.state().plugins.t3, true);
    await button("Add a rule").click();
    await dialog.getByRole("radio", { name: "Never" }).check({ force: true });
    await dialog.getByRole("checkbox", { name: "Message your threads or merge a pull request" }).check({ force: true });
    await dialog.getByRole("checkbox", { name: "Read threads" }).uncheck({ force: true });
    await dialog.getByRole("button", { name: "Save" }).click();
    await saved(() => assert.equal(saysFor(log.state(), "plugin.t3", "send"), "never"));
    await shot("plugin");
    await school.click();
    await saved(() => assert.equal(uses("school", "plugin.t3"), false));

    await page.goto(`${base}/passwords`);
    await button(/^discord\.com/).click();
    await shot("login");
    await page.getByRole("combobox", { name: "school signs in to discord.com" }).selectOption({ label: "Does it" });
    const access = () => Object.entries(log.state().loginAccess).find(([key]) => key.startsWith("school:"))?.[1];
    await saved(() => assert.equal(access(), "allow"));
    const never = page.getByRole("switch", { name: /^Never sign in here/ });
    await never.click();
    await saved(() => assert(log.state().sitesOff["discord.com"]));
    await never.click();
    await saved(() => assert(!log.state().sitesOff["discord.com"]));

    await page.goto(`${base}/passwords`);
    await button(/^google\.com/).click();
    await button("Sign school out of google.com").click();
    await saved(async () => {
      const { sessions } = await api("/api/sign-ins");
      const google = sessions.find((s: { site: string }) => s.site === "google.com");
      assert.deepEqual(
        google.bots.map((b: { botId: string }) => b.botId),
        ["inbox"],
      );
    });
    await page.goto(`${base}/passwords`);
    await button(/^github\.com/).click();
    await shot("passkey");
    await button(/^Remove passkey .* for github\.com$/).click();
    await saved(async () => assert.equal((await api("/api/sign-ins")).passkeys.length, 0));

    await page.goto(`${base}/passwords`);
    await button("Add a login").click();
    const password = dialog.getByLabel("Password", { exact: true });
    for (const [host, says] of [
      ["https://discord.com/login", /already/],
      ["my bank", /website's address/],
    ] as const) {
      await dialog.getByLabel("Website").fill(host);
      await dialog.getByLabel("Email or username").fill("someone");
      await password.fill("verify-not-saved");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await dialog.getByRole("alert").filter({ hasText: says }).waitFor();
      assert.equal(await password.inputValue(), "");
    }
    await shot("add-login");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();

    await button(/^1Password/).click();
    await shot("1password");
    await dialog.getByRole("button", { name: "Disconnect", exact: true }).click();
    await alert.getByRole("button", { name: "Disconnect", exact: true }).click();
    await page.getByText(/^Connect 1Password to use your logins/).waitFor();
    assert.equal(await button("Add a login").count(), 0);
    await button(/^1Password/).click();
    const token = dialog.getByLabel("Service account token");
    await token.fill("not a token");
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    await dialog.getByText(/It starts with ops_/).waitFor();
    assert.equal(await token.inputValue(), "");
    await token.fill("ops_lab-token-for-the-fake-vault");
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await button(/^1Password.*2 vaults/).waitFor();
    await button(/^discord\.com/).waitFor();
    if (!touch) assert.equal(await page.getByRole("navigation", { name: "Settings" }).count(), 1);
  },
  {
    with: (home) => ({
      accounts: labComposio(),
      logins: {
        source: labVault(),
        passkeys: passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
      },
    }),
  },
);
