import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const service = fileURLToPath(new URL("./service.mjs", import.meta.url));

function tunnel(team: string, audience: string) {
  return Bun.spawnSync(["node", service, "tunnel", "chitti.example.test"], {
    env: { ...process.env, CHITTI_ACCESS_TEAM: team, CHITTI_ACCESS_AUD: audience },
  });
}

test("service tunnel prints an Access-protected ingress and the pilot setup instructions", () => {
  const result = tunnel("test-team", "test-audience");
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain(
    '      access:\n        required: true\n        teamName: "test-team"\n        audTag:\n          - "test-audience"',
  );
  expect(result.stdout.toString()).toContain("service: http://127.0.0.1:4870");
  const setup = result.stderr.toString();
  expect(setup).toContain("one identity provider");
  expect(setup).toContain("Turn off email one-time PIN");
  expect(setup).toContain("one hour or less");
  expect(setup).toContain("Keep production locked until Chitti device login ships");
});

test("service tunnel prints no ingress when the team or audience is missing", () => {
  for (const result of [tunnel("", "test-audience"), tunnel("test-team", "")]) {
    expect(result.exitCode).toBe(2);
    expect(result.stdout.toString()).toBe("");
  }
});
