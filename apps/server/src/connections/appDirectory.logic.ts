import { appKeyOf } from "@chitti/core/brands";

export type DirectoryApp = { key: string; name: string; about: string };

const DOES: Record<string, string> = {
  gmail: "Read, search, draft and send email",
  googlecalendar: "Read your calendar, add and move events",
  googledrive: "Find, read, create and share files",
  googledocs: "Read, write and edit documents",
  googlesheets: "Read and edit spreadsheets",
  googletasks: "Read, add and finish tasks",
  googlemeet: "Set up and look up video calls",
  github: "Read code, and work with issues and pull requests",
  notion: "Search, read and write pages and databases",
  slack: "Read channels, search and send messages",
  discord: "Read your servers and profile",
  outlook: "Read, search, draft and send email",
  microsoft_teams: "Read chats and send messages",
  one_drive: "Find, read and share files",
  dropbox: "Find, read and share files",
  linear: "Read, create and update issues",
  jira: "Read, create and update issues",
  asana: "Read, create and update tasks",
  trello: "Read and move cards on your boards",
  todoist: "Read, add and finish tasks",
  airtable: "Read and edit your bases",
  hubspot: "Look up and update contacts and deals",
  salesforce: "Look up and update contacts and deals",
  linkedin: "Read your profile and write posts",
  twitter: "Read, search and write posts",
  reddit: "Read, search and write posts",
  youtube: "Search videos and manage your channel",
  spotify: "Find music, control playback and edit playlists",
  stripe: "Look up customers, payments and invoices",
  shopify: "Look up orders, products and customers",
  vercel: "Check deployments, projects and logs",
  cloudflare: "Manage domains, DNS and Workers",
  supabase: "Query and manage your databases",
  neon: "Query and manage your databases",
  sentry: "Look up errors and update issues",
  posthog: "Read dashboards, events and feature flags",
  figma: "Read files, designs and comments",
  canva: "Find, create and export designs",
  canvas: "Read courses, assignments and grades",
  calendly: "Look up bookings and share your times",
  cal: "Look up bookings and share your times",
};

const WELL_KNOWN = new Set(Object.keys(DOES).map(appKeyOf));
const LONGEST = 80;

export function plainAbout(name: string, description: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let text = description
    .replace(/\s+/g, " ")
    .trim()
    .replace(new RegExp(`^(?:the )?${escaped}(?: is| are)? (?:an? |the )?`, "i"), "")
    .split(/(?<=[a-z\d)]{3})[.;:](?:\s|$)| - /i)[0]!
    .trim();
  if (text.length > LONGEST) {
    const clause = text.search(
      /, (?:featuring|offering|with|including|providing|enabling|allowing|widely)\b| (?:that|which|enabling|allowing) /,
    );
    if (clause > 20) text = text.slice(0, clause);
  }
  if (text.length > LONGEST) {
    const cut = text.slice(0, LONGEST);
    const comma = cut.lastIndexOf(",");
    text = comma > 30 ? cut.slice(0, comma) : cut.slice(0, cut.lastIndexOf(" "));
    const whole = text.replace(/[,\s]+(?:and|or|with|for|to|of|in|on|by|from)(?:\s+\S+)?$/i, "");
    text = (whole.length > 30 ? whole : text).replace(/[,\s]+(?:the|an?)?$/i, "");
  }
  return text ? text[0]!.toUpperCase() + text.slice(1) : "";
}

export function directoryReader() {
  const apps: DirectoryApp[] = [];
  let entry: { slug?: string; name?: string; description?: string; open?: boolean } = {};
  let inSchemes = false;
  const field = (line: string) => {
    const match = /^ {4}"(slug|name|description)": (".*?"),?$/.exec(line);
    if (match) entry[match[1] as "slug" | "name" | "description"] = JSON.parse(match[2]!);
  };
  return {
    apps,
    line(line: string) {
      if (line === "  {") entry = {};
      else if (line.startsWith('    "authSchemes": [')) inSchemes = true;
      else if (inSchemes && line.startsWith("    ]")) inSchemes = false;
      else if (inSchemes) entry.open ||= line.trim().startsWith('"NO_AUTH"');
      else if (line === "  }," || line === "  }") {
        const { slug, name, description, open } = entry;
        if (slug && name && !open && /^[a-z0-9_]{1,80}$/.test(slug))
          apps.push({
            key: appKeyOf(slug),
            name: name.slice(0, 80),
            about: DOES[slug] ?? plainAbout(name, description ?? ""),
          });
        entry = {};
      } else if (line.startsWith('    "')) field(line);
    },
  };
}

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]+/g, "");

export function searchApps(apps: readonly DirectoryApp[], query: string, limit: number): DirectoryApp[] {
  const wanted = plain(query).trim();
  if (!wanted) return apps.slice(0, limit);
  const joined = wanted.replaceAll(" ", "");
  const words = wanted.split(/\s+/);
  const score = (app: DirectoryApp) => {
    const name = plain(app.name);
    const tight = name.replaceAll(" ", "");
    if (tight === joined) return 0;
    if (tight.startsWith(joined)) return 1;
    if (name.split(" ").some((word) => word.startsWith(joined))) return 2;
    const about = plain(app.about).split(" ");
    if (words.every((word) => about.some((part) => part.startsWith(word)) || name.includes(word)))
      return WELL_KNOWN.has(app.key) ? 2 : 3;
    return joined.length > 2 && tight.includes(joined) ? 4 : null;
  };
  return apps
    .flatMap((app, order) => {
      const rank = score(app);
      return rank === null ? [] : [{ app, rank: rank && rank + Math.log10(order + 1) }];
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ app }) => app);
}
