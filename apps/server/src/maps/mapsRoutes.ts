import { drawnBlocks } from "@chitti/core/dynamicCard.logic";
import { COORDINATES } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import type { Picture } from "./google.ts";
import { PHOTO_NAME } from "./maps.logic.ts";
import type { Maps } from "./maps.ts";

export const MAPS_ROUTES =
  /^\/api\/(?:maps\/(picture|photo)|bots\/([a-z][a-z0-9-]*)\/cards\/([\w-]{1,100})\/places\/(\d{1,2}))$/;

const NO_STORE = { "cache-control": "no-store" };
const missing = () => new Response("not found", { status: 404, headers: NO_STORE });

const picture = (found: Picture | null) =>
  found
    ? new Response(found.bytes, {
        headers: { "content-type": found.type, "cache-control": found.keep, "x-content-type-options": "nosniff" },
      })
    : missing();

export const mapsRoutes = ({ log, maps }: { log: EventLog; maps: Maps }) =>
  async function serve(url: URL): Promise<Response> {
    const [, kind, botId, itemId, index] = MAPS_ROUTES.exec(url.pathname) ?? [];
    const asked = url.searchParams;
    if (kind === "photo") {
      const name = asked.get("name") ?? "";
      return PHOTO_NAME.test(name) ? picture(await maps.photo(name)) : missing();
    }
    if (kind === "picture") {
      const [at, zoom] = [asked.get("at") ?? "", Number(asked.get("zoom"))];
      return COORDINATES.test(at) && Number.isInteger(zoom) && zoom > 0 && zoom < 22
        ? picture(await maps.map(at, zoom, asked.get("theme") === "dark"))
        : missing();
    }
    const item = log.botItem(botId!, itemId!);
    const block =
      item?.kind === "card" && item.card.type === "dynamic" ? drawnBlocks(item.card)[Number(index)] : undefined;
    return block?.type === "places" ? Response.json(await maps.view(block), { headers: NO_STORE }) : missing();
  };
