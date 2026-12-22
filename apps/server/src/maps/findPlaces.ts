import { travelText } from "@chitti/core/places.logic";
import { Travel } from "@chitti/core/protocol";
import { z } from "zod";
import { defineTool } from "../tools/gateway.ts";
import type { Maps } from "./maps.ts";

export const findPlacesTool = (maps: Maps) =>
  defineTool({
    name: "find_places",
    description:
      "Search Google Maps for restaurants, cafes, shops, gyms, doctors or any other place: 'ramen open late near me', 'Thai near campus for four'. Use it whenever he asks where to go or what is nearby, then show the best ones with one places block in show_card. Returns up to 8 places with their ids, rating, price, hours and travel time.",
    input: z.object({
      query: z.string().trim().min(1).max(200).describe("What to look for, e.g. 'ramen' or 'quiet cafe with outlets'"),
      near: z
        .string()
        .trim()
        .min(1)
        .max(120)
        .optional()
        .describe(
          "Where he starts from: the place or address he named, or 'lat, lng' from phone_location when he says 'near me' and named none. If phone_location is off or he says no, ask him where",
        ),
      open_now: z.boolean().default(false).describe("Only places open right now"),
      travel: Travel.default("drive").describe("How he gets there"),
    }),
    async run({ query, near, open_now, travel }) {
      const { places, ratings, backOn } = await maps.find({ query, near, openNow: open_now, travel });
      if (!places.length) return `Google Maps found nothing for "${query}". Try other words or a wider area.`;
      return [
        ...places.map((place, i) =>
          [
            `${i + 1}. ${place.id}`,
            place.name,
            place.rating?.toFixed(1),
            place.price,
            place.hours?.now,
            place.minutes === null ? null : travelText(place.minutes, travel),
            place.address,
          ]
            .filter(Boolean)
            .join(" | "),
        ),
        ...(ratings
          ? []
          : [`Ratings, prices and hours are missing: this month's free ones are used up until ${backOn}.`]),
        "",
        `Pick up to 6 and call show_card once with a places block: their ids${near ? ", the same near unless it was his phone's coordinates," : ""} and travel "${travel}". The card fills in every fact and links to Google Maps, so keep ratings, prices, hours and addresses out of your message, files, memory and voice notes. Say in one line which you'd pick and why, like "The first is the closest."`,
      ].join("\n");
    },
  });
