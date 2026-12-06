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
  expect(setup).toContain("Set CHITTI_PUBLIC_ORIGIN on Chitti to require a device passkey");
});

test("service tunnel prints no ingress when the team or audience is missing", () => {
  for (const result of [tunnel("", "test-audience"), tunnel("test-team", "")]) {
    expect(result.exitCode).toBe(2);
    expect(result.stdout.toString()).toBe("");
  }
});

test("worker-deploy uploads the checked-in module and VPC binding to the requested account", () => {
  const loader = `
    import assert from "node:assert/strict";
    globalThis.fetch = async (url, request) => {
      assert.equal(url, "https://api.cloudflare.com/client/v4/accounts/" + "a".repeat(32) + "/workers/scripts/chitti");
      assert.equal(request.method, "PUT");
      assert.equal(request.headers.authorization, "Bearer unit-test");
      const metadata = JSON.parse(await request.body.get("metadata").text());
      assert.equal(metadata.main_module, "index.js");
      assert.deepEqual(metadata.bindings, [{ type: "vpc_service", name: "CHITTI", service_id: "01a24a0a-7b35-7cf3-a5c8-a198c08169e0" }]);
      assert.equal(request.body.get("index.js").type, "application/javascript+module");
      assert.match(await request.body.get("index.js").text(), /env.CHITTI.fetch/);
      return Response.json({ success: true });
    };
  `;
  const result = Bun.spawnSync(
    ["node", "--import", `data:text/javascript,${encodeURIComponent(loader)}`, service, "worker-deploy"],
    {
      env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_API_TOKEN: "unit-test" },
    },
  );
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toBe("Uploaded Cloudflare Worker chitti.\n");
});
