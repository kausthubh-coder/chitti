import type { ServiceKey } from "../logins/serviceKeys.ts";
import type { Maps } from "./maps.ts";

const CONSOLE = "https://console.cloud.google.com";

const steps = (
  console: string,
) => `Work in his Google Cloud console, ${console}, one step at a time, and check each one on the page. His request covers making a project, the three APIs, the key, its limits and the quotas. It covers nothing about money and no terms.
1. Account: open the account menu at the top right first, before anything else, and read every Google account signed in there. If a dialog covers the menu, https://accounts.google.com/AccountChooser lists them too. If there is more than one, or the only one isn't an account of his that you know, ask him which with ask_question, with each of them as an option, and wait. Then switch to the one he picked. Sign in with sign_in. For a 2-step prompt or a bot check, call need_you.
2. Terms: if Google asks to accept its terms, leave the box empty and call confirm_action first (action other). Tick it only after he allows it.
3. Project: make one named Chitti Maps, or use it if it is there.
4. Billing: Google Maps only works with a billing account. Never type or pick a card, start a free trial, make a billing account or link one. If billing isn't on for this project, open that page, stop there and call need_you with where tab, control set to the button he needs, and one line as reason: "Google wants a billing account before Maps works. Chitti stops before the free monthly amount runs out." When he gives the screen back, check that billing is on, then carry on. If he skips it, stop and say in one line what is left.
5. APIs: turn on exactly these three: Places API (New), Routes API, Maps Static API. The older "Places API" is a different one.
6. Key: under Keys & Credentials, make an API key named Chitti and restrict it to those three APIs. No application restriction.
7. Save it: with the key showing, call save_key with only the service, then with key. Don't press Copy. If it fails because Google needs time, do step 8 first, then use Show key and try again.
8. Daily quotas, on each API's Quotas page, only the ones per day: Places API (New): SearchText 32, GetPlace 32, GetPhotoMedia 32. Routes API: route matrix elements 322. Maps Static API: static maps 322. Lower only these. If the page won't take one, leave it and tell him which.
9. Show him it works: call find_places for something near him if you know where he is. Then tell him in one or two lines what is set up and what isn't.`;

export function googleMapsKey(maps: Maps, console = CONSOLE): ServiceKey {
  return {
    id: "google-maps",
    name: "Google Maps",
    hosts: [new URL(console).hostname],
    steps: steps(console),
    ...maps.key,
  };
}
