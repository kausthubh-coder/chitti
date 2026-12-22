import assert from "node:assert/strict";
import { checkChat } from "./chat-fixture.ts";

await checkChat(
  "new-bot",
  async ({ chitti, page, base, shot }) => {
    const { log } = chitti;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const form = page.getByRole("form", { name: "New bot" });
    const bot = (id: string) => log.state().bots[id]?.bot;
    const NEW = { browser: true, mac: true, downloads: "ask" };

    await page.goto(`${base}/`);
    await page.getByRole("heading", { name: "Who do you want first?" }).waitFor();
    await shot("first");
    await button("Start chat").click();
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

    await open();
    await page.keyboard.press("Escape");
    await form.waitFor({ state: "detached" });
    assert.equal(Object.keys(log.state().bots).length, 2);
  },
  { empty: true },
);
