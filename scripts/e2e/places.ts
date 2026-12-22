import assert from "node:assert/strict";
import { LAB_PLACES, labMaps } from "../../apps/server/src/seed/labMaps.ts";
import { checkChat } from "./chat-fixture.ts";

const IDS = LAB_PLACES.map(({ id }) => id);

await checkChat(
  "places",
  async ({ page, base, shot, chitti, touch }) => {
    await page.goto(`${base}/b/errands`);
    const card = page.getByRole("region", { name: "Thai near campus" });
    const first = card.getByRole("button", { name: /^Thai Garden 4\.6 · \$\$ · until 10 8 min walk$/ });
    await first.waitFor();
    assert.equal(await card.getByRole("listitem").count(), 3);
    await card.getByRole("img", { name: "Map with Thai Garden, Bangkok House, Lotus Kitchen" }).waitFor();
    const loaded = () =>
      card
        .locator("img")
        .evaluateAll((images) =>
          images.every((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0),
        );
    for (let i = 0; i < 100 && !(await loaded()); i++) await page.waitForTimeout(50);
    assert.ok(await loaded(), "every picture on the card loads");
    assert.equal(await card.locator(".ppin").count(), 3);
    assert.equal(await card.locator(".gmaps").textContent(), "Google Maps");
    const box = (await card.boundingBox())!;
    for (const pin of await card.locator(".ppin, .pme").all()) {
      const spot = (await pin.boundingBox())!;
      assert.ok(spot.x > box.x && spot.x + spot.width < box.x + box.width, "pins stay on the map");
    }
    const row = (await first.boundingBox())!;
    assert.ok(row.height >= 44, `rows are easy to tap: ${row.height}`);
    await shot("card");

    await first.click();
    const sheet = page.getByRole("dialog", { name: "Thai Garden" });
    await sheet.getByText("8 min walk").waitFor();
    await sheet.getByText("Walking and biking times may miss sidewalks or paths.").waitFor();
    await sheet.getByText("11:00 AM – 10:00 PM").first().waitFor();
    assert.equal(await sheet.getByRole("link", { name: "Maya R." }).count(), 1);
    assert.match(
      (await sheet.getByRole("link", { name: "Directions" }).getAttribute("href"))!,
      new RegExp(`destination_place_id=${IDS[0]}&travelmode=walking$`),
    );
    await page.waitForTimeout(500);
    await shot("place");
    await sheet.getByRole("button", { name: "Close" }).click();
    await sheet.waitFor({ state: "detached" });

    const html = await page.content();
    assert.ok(!html.includes("lab-has-no-key"), "the key isn't in the page");

    if (!touch) return;
    chitti.maps.view = async (block) => ({
      map: null,
      places: block.places.map((id, i) => ({
        id,
        name: i ? null : "Thai Garden",
        address: null,
        rating: null,
        price: null,
        hours: null,
        minutes: null,
        photos: [],
        url: `https://www.google.com/maps/search/?api=1&query=place&query_place_id=${id}`,
        directions: "https://www.google.com/maps/dir/?api=1",
      })),
      note: "This month's free Google Maps lookups are used up. Back on Jan 1: place details, the map.",
    });
    await page.reload();
    await card.getByText("This month's free Google Maps lookups are used up.").waitFor();
    assert.equal(await card.getByRole("link", { name: "Place 2 Open in Google Maps" }).count(), 1);
    await shot("spent");
  },
  { with: () => ({ maps: labMaps() }) },
);
