import { z } from "zod";
import { Recording } from "./outbox.logic";

const Original = Recording.extend({ botId: z.string(), mac: z.string() });
type Original = z.infer<typeof Original>;

function restored(saved: string | null): Original[] {
  if (!saved) return [];
  try {
    return z.array(Original).parse(JSON.parse(saved));
  } catch {
    return [];
  }
}

export function createOriginals(phone: {
  saved: string | null;
  save: (originals: string) => void;
  mac: () => string;
  exists: (uri: string) => boolean;
  upload: (original: Original) => Promise<unknown>;
}) {
  let originals = restored(phone.saved);
  let running = false;
  const change = (next: Original[]) => {
    originals = next;
    phone.save(JSON.stringify(originals));
  };
  async function run() {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const next = originals.find(({ mac }) => mac === phone.mac());
        if (!next) return;
        const others = () => originals.filter((original) => original !== next);
        if (phone.exists(next.uri)) {
          try {
            await phone.upload(next);
          } catch {
            change([...others(), next]);
            return;
          }
        }
        change(others());
      }
    } finally {
      running = false;
    }
  }
  return {
    run,
    add(botId: string, { name, uri }: Recording) {
      change([...originals, { botId, name, uri, mac: phone.mac() }]);
      void run();
    },
  };
}
