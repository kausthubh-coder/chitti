import assert from "node:assert/strict";
import { resolve } from "node:path";
import { labComposio } from "../../apps/server/src/connections/labComposio.ts";
import { LAB_CLIENT, LAB_KEY, startLabMcp } from "../../apps/server/src/seed/labMcp.ts";
import { checkChat } from "./chat-fixture.ts";

const PROVIDER = "https://connect.example.test/authorize/**";
const COMMAND = resolve("apps/server/src/seed/labMcpCommand.ts").replaceAll("\\", "/");

await checkChat(
  "connections",
  async ({ chitti, page, base, shot }) => {
    const lab = startLabMcp();
    try {
      const { log } = chitti;
      const context = page.context();
      await context.route(PROVIDER, (route) =>
        route.fulfill({ contentType: "text/html", body: "<h1>Lab sign-in</h1>" }),
      );
      const plain = { secrets: [], oauthClient: null };
      const server = (area: string) => `${lab.url}/${area}/mcp`;
      for (const [name, area] of [
        ["Notes", "notes"],
        ["Weather", "weather"],
      ] as const)
        await chitti.mcp.save({ name, link: { type: "url", url: server(area) }, ...plain }, base);
      const dialog = page.getByRole("dialog");
      const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
      const inSheet = (name: string | RegExp) => dialog.getByRole("button", { name, exact: typeof name === "string" });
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
      const apps = (id: string) => log.state().bots[id]!.bot.apps;
      const tool = async (botId: string, name: string, args: unknown) => {
        const { url, token } = chitti.gateway.endpoint(botId, "manager");
        const reply = await chitti.gateway.handle(
          new Request(url, {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
          }),
        );
        return ((await reply.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
      };
      const logosLoaded = () =>
        page.waitForFunction(() =>
          [...document.querySelectorAll<HTMLImageElement>("dialog .logo img")].every(
            (logo) => logo.naturalWidth > 0 || logo.getBoundingClientRect().top > innerHeight,
          ),
        );
      const signInWith = async (name: string) => {
        const popup = context.waitForEvent("page");
        await inSheet(name).click();
        const tab = await popup;
        await tab.waitForURL(PROVIDER);
        return tab;
      };

      await page.goto(`${base}/accounts`);
      await button("Add another Gmail").waitFor();
      await button(/^Notes/).waitFor();
      assert.equal(await button("Add another Drive").count(), 0);
      await shot("accounts");

      await button("Add another Gmail").click();
      await inSheet("Sign in to Gmail").waitFor();
      await shot("another-gmail");
      const tab = await signInWith("Sign in to Gmail");
      await dialog.getByText("Finish signing in on the Gmail page").waitFor();
      await shot("another-gmail-waiting");
      await tab.close();
      await page.getByRole("dialog", { name: "Gmail is connected" }).waitFor();
      await dialog.getByLabel("What to call it").fill("Chess club");
      await dialog.getByRole("switch", { name: /errands/ }).click();
      await saved(() => assert(apps("errands").includes("gmail/main")));
      await shot("another-gmail-connected");
      await inSheet("Done").click();
      await saved(() => assert.equal(log.state().accountLabels["gmail/main"], "Chess club"));
      assert.deepEqual(
        apps("inbox").filter((app) => app.startsWith("gmail")),
        ["gmail/personal", "gmail/work"],
      );
      await button(/^Gmail · Chess club/).waitFor();

      const list = await tool("inbox", "account_tools", {});
      assert.match(list, /gmail\/personal.*Personal.*kausthubh@example\.com.*\(default\)/);
      assert.match(list, /gmail\/work.*Work.*kausthubh@studio\.example\.com/);
      const read = (account: string) =>
        tool("inbox", "use_account", {
          tool: `gmail/${account}/GMAIL_FETCH_EMAILS`,
          arguments: {},
          why: "Look for the invoice",
        });
      assert.match(await read("work"), /Invoice 0142/);
      assert.doesNotMatch(await read("personal"), /Invoice 0142/);

      await button("Add an app").click();
      await dialog
        .getByRole("button", { name: /^Add (another )?/ })
        .nth(3)
        .waitFor();
      await logosLoaded();
      await shot("search");
      await dialog.getByRole("searchbox", { name: "Search apps" }).fill("music");
      await inSheet("Add Spotify").waitFor();
      await logosLoaded();
      await shot("search-music");
      await inSheet("Add Spotify").click();
      await inSheet("Sign in to Spotify").waitFor();
      await page.waitForTimeout(300);
      await shot("spotify");
      await (await signInWith("Sign in to Spotify")).close();
      await page.getByRole("dialog", { name: "Spotify is connected" }).waitFor();
      await inSheet("Done").click();
      await button(/^Spotify/).waitFor();

      await button("Add a custom MCP").click();
      await shot("server-empty");
      await dialog.getByLabel("Link", { exact: true }).last().fill("not a link");
      await inSheet("Connect").click();
      await dialog.getByText("Use a link that starts with https://.").waitFor();
      await dialog.getByLabel("Link", { exact: true }).last().fill(server("photos"));
      await dialog.getByLabel("Name").fill("Photos");
      await inSheet("Connect").click();
      const openPage = dialog.getByRole("link", { name: "Open its sign-in page" });
      await openPage.waitFor();
      await shot("server-sign-in");
      const photos = context.waitForEvent("page");
      await openPage.click();
      await (await photos).getByText("Photos is connected").waitFor();
      await (await photos).close();
      await page.getByRole("dialog", { name: "Photos is connected" }).waitFor();
      await dialog.getByRole("switch", { name: /research/ }).click();
      await saved(() => assert(apps("research").includes("mcp.photos")));
      await shot("server-connected");
      await inSheet("Done").click();

      await button("Add a custom MCP").click();
      await dialog.getByLabel("Link", { exact: true }).last().fill(server("tracker"));
      await dialog.getByLabel("Name").fill("Package tracker");
      await inSheet("Connect").click();
      await dialog.getByText(/It may need a key/).waitFor();
      await inSheet("It needs a key").click();
      await dialog.getByLabel("Header").fill("X-Api-Key");
      await dialog.getByLabel("Secret").fill(LAB_KEY);
      await shot("server-key");
      await inSheet("Try again").click();
      await page.getByRole("dialog", { name: "Package tracker is connected" }).waitFor();
      await inSheet("Done").click();
      assert(!(await (await fetch(`${base}/api/connections`)).text()).includes(LAB_KEY));

      await button("Add a custom MCP").click();
      await dialog.getByRole("radio", { name: "Command" }).check({ force: true });
      await dialog.getByLabel("Full command").fill(`bun "${COMMAND}"`);
      await dialog.getByLabel("Name").fill("Lab notes");
      await inSheet("Run it and connect").click();
      await dialog.getByText(/NOTES_KEY is missing/).waitFor({ timeout: 20_000 });
      await shot("command-failed");
      await inSheet("It needs a key").click();
      await dialog.getByLabel("Variable").fill("NOTES_KEY");
      await dialog.getByLabel("Secret").fill("lab");
      await inSheet("Try again").click();
      await page.getByRole("dialog", { name: "Lab notes is connected" }).waitFor({ timeout: 20_000 });
      await inSheet("Done").click();

      await button("Add a custom MCP").click();
      await dialog.getByLabel("Link", { exact: true }).last().fill(server("private"));
      await dialog.getByLabel("Name").fill("Lab bookings");
      await inSheet("Connect").click();
      await dialog.getByLabel("Client ID").fill(LAB_CLIENT.id);
      await dialog.getByLabel("Client secret").fill(LAB_CLIENT.secret);
      await shot("server-client");
      await inSheet("Try again").click();
      await openPage.waitFor();
      const bookings = context.waitForEvent("page");
      await openPage.click();
      await (await bookings).getByText("Lab bookings is connected").waitFor();
      await (await bookings).close();
      await page.getByRole("dialog", { name: "Lab bookings is connected" }).waitFor();
      await inSheet("Done").click();
      await shot("accounts-full");

      await page.goto(`${base}/accounts/mcp.weather`);
      await page.getByText(/having trouble right now/).waitFor();
      await shot("server-down");
      await button("Try again").click();
      await page.getByText(/having trouble right now/).waitFor();
      lab.recover();
      await button("Try again").click();
      await page.getByText("Connected", { exact: true }).waitFor();
      await page.getByText(/^Reads · 2/).waitFor();
      await shot("server-page");

      await page.goto(`${base}/accounts/${encodeURIComponent("gmail/work")}`);
      await button(/^Name/).click();
      await inSheet("School").click();
      await dialog.getByLabel("What to call it").fill("Studio");
      await shot("rename");
      await inSheet("Save").click();
      await saved(() => assert.equal(log.state().accountLabels["gmail/work"], "Studio"));
      await dialog.waitFor({ state: "detached" });
      await shot("account");

      await page.goto(`${base}/b/inbox`);
      await button(/^inbox: details/).click();
      await button(/^What it can use|^Can use|can use/i)
        .first()
        .click();
      const first = page.getByRole("combobox", { name: "Gmail it uses first" });
      await first.scrollIntoViewIfNeeded();
      await shot("default-account");
      await first.selectOption({ label: "Studio" });
      await saved(() => assert.deepEqual(log.state().bots.inbox!.bot.defaultAccounts, { gmail: "work" }));

      await page.goto(`${base}/b/errands`);
      const todoist = page.getByRole("region", { name: "Connect Todoist" });
      await todoist.waitFor();
      await shot("chat-card");
      await todoist.getByRole("button", { name: "Connect", exact: true }).click();
      await inSheet("Close").click();
      await todoist.getByRole("button", { name: "Connect", exact: true }).click();
      await shot("chat-sheet");
      await (await signInWith("Sign in to Todoist")).close();
      await page.getByText("Todoist is connected").waitFor();
      assert.equal(await dialog.count(), 0);
      await saved(() => assert(apps("errands").some((app) => app.startsWith("todoist"))));
      const seen = () =>
        log.state().bots.errands!.items.filter((item) => item.kind === "bot" && item.at > opened).length;
      const opened = Date.now() - 5000;
      await saved(() => assert(seen() > 0));
      await shot("chat-connected");

      await tool("errands", "connect_app", {
        command: `bun "${COMMAND}" --read-only`,
        server_name: "Shopping list",
        why: "To read your shopping list",
      });
      const asked = page.getByRole("region", { name: "Add Shopping list" });
      await asked.waitFor();
      await shot("chat-server");
      await asked.getByRole("button", { name: "Review", exact: true }).click();
      assert.equal(await dialog.getByLabel("Full command").inputValue(), `bun ${COMMAND} --read-only`);
      await shot("chat-server-sheet");
      await inSheet("Run it and connect").click();
      await dialog.getByText(/NOTES_KEY is missing/).waitFor({ timeout: 20_000 });
      await inSheet("Close").click();
      await asked.getByText("Shopping list didn't finish connecting.").waitFor();
      await shot("chat-server-failed");
      await asked.getByRole("button", { name: "Try again", exact: true }).click();
      await inSheet("It needs a key").click();
      await dialog.getByLabel("Variable").fill("NOTES_KEY");
      await dialog.getByLabel("Secret").fill("lab");
      await inSheet("Run it and connect").click();
      await page.getByText("Shopping list is connected").waitFor({ timeout: 20_000 });
      assert(apps("errands").includes("mcp.shopping-list"));
      await page.waitForTimeout(400);
      await shot("chat-server-connected");
    } finally {
      await lab.stop();
    }
  },
  { with: () => ({ accounts: labComposio() }) },
);
