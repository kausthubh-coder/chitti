import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const doctor = fileURLToPath(new URL("./doctor.mjs", import.meta.url));

test("the doctor rejects a Mac whose Tailscale identity lacks tag:mac-mini", () => {
  const run = (tags: string[]) => {
    const fixture = `
      import cp from "node:child_process";
      import { syncBuiltinESMExports } from "node:module";
      Object.defineProperty(process, "platform", { value: "darwin" });
      cp.spawnSync = (cmd, args) => {
        if (cmd !== "tailscale" || args.join(" ") !== "status --json") throw new Error("Unexpected command");
        return { status: 0, stdout: JSON.stringify({ Self: { Tags: ${JSON.stringify(tags)} } }) };
      };
      syncBuiltinESMExports();
    `;
    return Bun.spawnSync(["node", "--import", `data:text/javascript,${encodeURIComponent(fixture)}`, doctor], {
      env: { ...process.env, CODEX_CI: "1" },
    });
  };
  const untagged = run(["tag:other"]);
  expect(untagged.exitCode).toBe(1);
  expect(untagged.stdout.toString()).toContain("FAIL  could not verify Tailscale tag:mac-mini on this Mac");
  expect(untagged.stdout.toString()).toContain("apply tag:mac-mini to this Mac in the Tailscale admin console");
  expect(run(["tag:mac-mini"]).stdout.toString()).toContain("ok    this Mac has Tailscale tag:mac-mini");
});
