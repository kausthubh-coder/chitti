import { expect, test } from "bun:test";
import pin from "./codexRealtime.pin.json";

const codex = Bun.which("codex");

test.skipIf(!codex)("realtime voice was checked live on the installed Codex", () => {
  const installed = Bun.spawnSync([codex!, "--version"]).stdout.toString().trim().split(/\s+/).at(-1);
  if (installed !== pin.codex)
    throw new Error(
      `Codex ${installed} is installed, but realtime voice was last checked on ${pin.codex}. Codex 0.174 changed realtime v3 without changing its schema (it rejects input_audio.append), so run the live check: bun run dev, then bun run e2e:call <webUrl> --pin. It re-pins only when a bot heard and answered through Codex.`,
    );
  expect(installed).toBe(pin.codex);
});
