import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

await checkChat(
  "new-bot",
  async ({ chitti, page, base, shot, touch }) => {
    const { log } = chitti;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const form = page.getByRole("form", { name: "New bot" });
    const bot = (id: string) => log.state().bots[id]?.bot;
    const NEW = { browser: true, mac: true, downloads: "ask" };

    await page.goto(`${base}/`);
    await page.getByRole("heading", { name: "Who do you want first?" }).waitFor();
    await shot("first");
    if (touch) await button("Start chat").click();
    else await page.getByRole("button", { name: /^school/ }).click();
    await page.waitForURL(/\/b\//);
    const first = new URL(page.url()).pathname.slice(3);
    assert(bot(first)!.job.length > 0);
    assert.deepEqual(bot(first)!.screenAccess, NEW);
    await page.getByLabel(`Message ${first}`, { exact: true }).waitFor();

    const open = async () => {
      await page.goto(`${base}/`);
      await button("New bot").first().click();
      await form.waitFor();
      await button("Make your own").click();
      await button("Create").waitFor();
    };
    await open();
    const name = form.getByLabel("Name", { exact: true });
    const create = button("Create");
    assert(await create.isDisabled());
    await name.fill(first);
    await form.getByText(/taken/).waitFor();
    assert(await create.isDisabled());
    await name.fill("Trip Planner");
    await button("Change look").click();
    await form.getByRole("button", { name: "teal", exact: true }).click();
    await form.getByRole("button", { name: "Shape 3", exact: true }).click();
    await form.getByRole("button", { name: "Monocle", exact: true }).click();
    await shot("own");
    await create.click();
    await page.waitForURL(`${base}/b/trip-planner`);
    const trip = bot("trip-planner")!;
    assert.equal(trip.name, "Trip Planner");
    assert.equal(trip.color, "teal");
    assert.equal(trip.blob, 2);
    assert.equal(trip.accessory, "monocle");
    assert.equal(trip.job, "");
    assert.deepEqual(trip.apps, []);
    assert.deepEqual(trip.screenAccess, NEW);

    await page.goto(`${base}/`);
    await button("New bot").first().click();
    if (touch) await button("See all").click();
    const search = form.getByLabel("Search ready-made bots");
    await search.focus();
    await page.keyboard.type("water my plants");
    await form.getByText("No ready-made bot for that.").waitFor();
    await shot("none");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Garden");
    assert.equal(await form.getByLabel("What should it do?").inputValue(), "water my plants");
    await page.keyboard.press("Enter");
    await page.waitForURL(`${base}/b/garden`);
    assert.equal(bot("garden")!.job, "water my plants");

    await page.goto(`${base}/`);
    await button("New bot").first().click();
    if (touch) await button("See all").click();
    await search.focus();
    await page.keyboard.type("receipts");
    await form.getByRole("button", { name: /^receipts.*Needs Gmail$/ }).waitFor();
    await shot("search");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.waitForURL(`${base}/b/receipts`);
    assert(bot("receipts")!.job.length > 0);

    await open();
    await page.keyboard.press("Escape");
    await form.waitFor({ state: "detached" });
    assert.equal(Object.keys(log.state().bots).length, 4);
  },
  { empty: true },
);
