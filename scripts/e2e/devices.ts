import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { join } from "node:path";
import { customFetch, exportJWK, generateKeyPair, SignJWT } from "jose";
import { chromium, firefox, type Locator, type Page } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { openDeviceStore } from "../../apps/server/src/devices/deviceStore.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { ACCESS_ASSERTION, cloudflareAccessWhoIs } from "../../apps/server/src/http/whoIs.ts";
import { seedLab } from "../../apps/server/src/seed/lab.ts";
import { root } from "../checkout.mjs";

const COOKIE = "__Host-chitti_device";
const ACCESS_EMAIL = "example@example.test";
const host = "chitti-device.example.test";
const origin = `https://${host}`;
const report = join(root, ".agents", "reports", "devices");
const scratch = join(root, ".verify");
mkdirSync(report, { recursive: true });
mkdirSync(scratch, { recursive: true });

async function holdRoute(page: Page, path: string) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**${path}`, async (route) => {
    await released;
    await route.continue();
  });
  return { release };
}

async function localProxy(target: URL, home: string, assertion: string | null, clientIp: () => string) {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      `/CN=${host}`,
      "-keyout",
      join(home, "proxy.key"),
      "-out",
      join(home, "proxy.crt"),
    ],
    { stdio: "ignore" },
  );
  const headers = (req: IncomingMessage) => ({
    ...req.headers,
    host: target.host,
    "x-forwarded-proto": "https",
    "x-chitti-public-origin": origin,
    "x-chitti-client-ip": clientIp(),
    ...(assertion ? { [ACCESS_ASSERTION]: assertion } : {}),
  });
  const proxy = createServer(
    { key: readFileSync(join(home, "proxy.key")), cert: readFileSync(join(home, "proxy.crt")) },
    (req, res) => {
      const upstream = httpRequest(
        new URL(req.url!, target),
        { method: req.method, headers: headers(req) },
        (response) => {
          res.writeHead(response.statusCode!, response.headers);
          response.pipe(res);
        },
      );
      upstream.on("error", () => res.destroy());
      req.pipe(upstream);
    },
  );
  const sockets = new Set<Socket>();
  proxy.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  proxy.on("upgrade", (req, socket, head) => {
    const upstream = httpRequest(new URL(req.url!, target), { headers: headers(req) });
    upstream.on("upgrade", (response, other, otherHead) => {
      const rawHeaders = response.rawHeaders;
      const lines = [`HTTP/1.1 ${response.statusCode} ${response.statusMessage}`];
      for (let i = 0; i < rawHeaders.length; i += 2) lines.push(`${rawHeaders[i]}: ${rawHeaders[i + 1]}`);
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length) other.write(head);
      if (otherHead.length) socket.write(otherHead);
      socket.pipe(other).pipe(socket);
      socket.on("close", () => other.destroy());
      other.on("close", () => socket.destroy());
      socket.on("error", () => other.destroy());
      other.on("error", () => socket.destroy());
    });
    upstream.on("response", (response) => {
      socket.end(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\nConnection: close\r\n\r\n`);
    });
    upstream.on("error", () => socket.destroy());
    upstream.end();
  });
  await new Promise<void>((ready, fail) => {
    proxy.once("error", fail);
    proxy.listen(0, "127.0.0.1", ready);
  });
  return {
    port: (proxy.address() as AddressInfo).port,
    close() {
      for (const socket of sockets) socket.destroy();
      proxy.close();
    },
  };
}

const scenarios = [
  { width: 390, height: 844, theme: "light", qr: false },
  { width: 390, height: 844, theme: "dark", qr: true },
  { width: 1440, height: 900, theme: "light", qr: true },
  { width: 1440, height: 900, theme: "dark", qr: false },
] as const;

async function drive(useAccess: boolean) {
  const mode = useAccess ? "access" : "public";
  const home = mkdtempSync(join(scratch, "device-login-"));
  const config = loadConfig({
    PORT: "1",
    CHITTI_HOME: home,
    CHITTI_SEED: "lab",
    CHITTI_PUBLIC_ORIGIN: origin,
    ...(useAccess
      ? {
          CHITTI_ACCESS_TEAM: "chitti-test",
          CHITTI_ACCESS_AUD: "chitti-test-audience",
          CHITTI_ACCESS_EMAILS: ACCESS_EMAIL,
        }
      : {}),
  });
  const keys = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "test", alg: "RS256", use: "sig" };
  const assertion = config.access
    ? await new SignJWT({ email: ACCESS_EMAIL })
        .setIssuer(config.access.issuer)
        .setAudience(config.access.audience)
        .setExpirationTime("10m")
        .setProtectedHeader({ alg: "RS256", kid: "test" })
        .sign(keys.privateKey)
    : null;
  const chitti = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
  });
  seedLab(chitti.log);
  const devices = openDeviceStore(join(home, "device-auth.sqlite"), host);
  const server = startHttp({
    ...config,
    port: 0,
    chitti,
    whoIs: async (_req, peer) => (peer?.address === "127.0.0.1" ? { route: "tailscale", user: "Fixture" } : null),
    publicIngress: {
      devices,
      access: config.access
        ? cloudflareAccessWhoIs(config.access, { [customFetch]: async () => Response.json({ keys: [jwk] }) })
        : null,
    },
  });
  let clientIp = "192.0.2.10";
  const proxy = await localProxy(server.url, home, assertion, () => clientIp);
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: [`--host-resolver-rules=MAP ${host}:443 127.0.0.1:${proxy.port}`, "--ignore-certificate-errors"],
  });
  try {
    assert.equal((await fetch(new URL("/api/health", server.url))).status, 200);
    for (const scenario of useAccess ? [scenarios[0]] : scenarios) {
      const { width, height, theme, qr } = scenario;
      clientIp = `192.0.2.${10 + scenarios.indexOf(scenario)}`;
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
      context.setDefaultTimeout(10_000);
      await context.addInitScript(() => localStorage.setItem("chitti-theme", "system"));
      const settings = await context.newPage();
      const page = await context.newPage();
      const errors: string[] = [];
      for (const view of [settings, page]) view.on("pageerror", (error) => errors.push(error.name));
      const shot = (view: Page, screen: string, mask: Locator[] = []) =>
        view.screenshot({ path: join(report, `${mode}-${width}-${theme}-${screen}.png`), mask, maskColor: "#77746f" });
      const cdp = await context.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });

      const devicesSection = settings.locator("section.devices");
      await settings.goto(new URL("/settings", server.url).href);
      await devicesSection.getByRole("button", { name: "Add a device", exact: true }).waitFor();
      await devicesSection.scrollIntoViewIfNeeded();
      await shot(settings, "devices-empty");
      await settings.getByRole("button", { name: "Add a device", exact: true }).click();
      const codeOutput = settings.locator("code");
      const qrImage = settings.getByRole("img", { name: "Scan to add a device" });
      await qrImage.waitFor();
      await settings.locator(".dv-code").evaluate((card) => card.scrollIntoView({ block: "center" }));
      await shot(settings, "devices-code", [codeOutput, qrImage]);
      const code = (await codeOutput.textContent())!;
      assert.equal(code.length, 19);
      const chatUrl = `${origin}/b/errands`;
      await page.goto(chatUrl);
      const signIn = page.getByRole("heading", { name: "Sign in to Chitti" });
      await signIn.waitFor();
      await shot(page, "sign-in");
      const thing = width === 390 ? "phone" : "device";
      const codeField = page.getByLabel("Code", { exact: true });
      const deviceName = width === 390 ? "My phone" : "My laptop";
      if (qr) {
        const link = await settings.getByRole("link", { name: "Open enrollment link" }).getAttribute("href");
        if (!link) throw new Error("Settings had no enrollment link");
        await page.goto(link);
        if ((await codeField.inputValue()) !== code) throw new Error("Enrollment link did not fill the code");
        assert.equal(new URL(page.url()).hash, "");
        await page.getByText("Filled in from the QR code.").waitFor();
        await shot(page, "enroll-qr", [codeField]);
      } else {
        await page.getByRole("button", { name: `Add this ${thing}` }).click();
        await codeField.waitFor();
        await page.getByLabel("Device name").fill("");
        await shot(page, "enroll-empty");
        await codeField.fill("zzzz zzzz zzzz zzzz");
        assert.equal(await codeField.inputValue(), "ZZZZ-ZZZZ-ZZZZ-ZZZZ");
        await page.getByLabel("Device name").fill(deviceName);
        await page.getByRole("button", { name: "Create a passkey" }).click();
        await page.getByRole("alert").filter({ hasText: "That code didn't work" }).waitFor();
        assert.equal(await codeField.getAttribute("aria-invalid"), "true");
        await shot(page, "enroll-wrong-code");
        await codeField.fill(code.toLowerCase().replaceAll("-", ""));
        assert.equal(await codeField.inputValue(), code);
      }
      await page.getByLabel("Device name").fill(deviceName);
      await shot(page, "enroll", [codeField]);
      const held = await holdRoute(page, "/api/device-auth/enroll/options");
      const enrollment = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/device-auth/enroll/verify");
      await page.getByRole("button", { name: "Create a passkey" }).click();
      await page.getByRole("button", { name: "Waiting for your passkey…" }).waitFor();
      await shot(page, "enroll-waiting", [codeField]);
      held.release();
      assert.equal((await enrollment).status(), 200);
      await page.waitForURL((url) => url.pathname !== "/device-sign-in");
      assert.equal((await context.cookies(origin)).filter((cookie) => cookie.name === COOKIE).length, 1);

      await context.clearCookies({ name: COOKIE });
      await page.goto(chatUrl);
      await signIn.waitFor();
      await page.route("**/api/device-auth/sign-in/verify", (route) =>
        route.fulfill({ status: 401, json: { error: "Chitti couldn't verify that passkey. Try again." } }),
      );
      await page.getByRole("button", { name: "Sign in with a passkey" }).click();
      await page.getByRole("alert").filter({ hasText: "didn't accept that passkey" }).waitFor();
      await shot(page, "sign-in-error");
      await page.unroute("**/api/device-auth/sign-in/verify");
      const heldSignIn = await holdRoute(page, "/api/device-auth/sign-in/options");
      const signedIn = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/device-auth/sign-in/verify");
      await page.getByRole("button", { name: "Sign in with a passkey" }).click();
      await page.getByRole("button", { name: "Waiting for your passkey…" }).waitFor();
      await shot(page, "sign-in-waiting");
      heldSignIn.release();
      assert.equal((await signedIn).status(), 200);
      await page.waitForURL(chatUrl);
      const session = (await context.cookies(origin)).find((cookie) => cookie.name === COOKIE);
      assert.deepEqual(
        { httpOnly: session?.httpOnly, secure: session?.secure, sameSite: session?.sameSite, path: session?.path },
        { httpOnly: true, secure: true, sameSite: "Strict", path: "/" },
      );
      if (!useAccess && scenario === scenarios[0]) {
        await page.getByRole("button", { name: "Add", exact: true }).click();
        const chooser = page.waitForEvent("filechooser");
        await page.getByRole("button", { name: /Attach screenshots/ }).click();
        const upload = page.waitForResponse(
          (response) => new URL(response.url()).pathname === "/api/bots/errands/files",
        );
        await (await chooser).setFiles({
          name: "device-proof.png",
          mimeType: "image/png",
          buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jL9sAAAAASUVORK5CYII=",
            "base64",
          ),
        });
        const stored = await upload;
        assert.equal(stored.request().headers()["x-chitti"], "1");
        assert.equal(stored.status(), 200);
        await page.locator(".tray li").first().waitFor();
        console.log("ok public: Composer attachment upload accepted");
      }
      const composer = page.getByLabel("Message errands");
      const message = `Checking in from my ${width === 390 ? "phone" : "laptop"} (${theme}).`;
      await composer.fill(message);
      await composer.press("Enter");
      await page.locator(".msg:not(.me)", { hasText: `Got it: ${message}` }).waitFor();
      await shot(page, "chat");

      await settings.reload();
      const remove = settings.getByRole("button", { name: `Remove ${deviceName}` });
      await remove.scrollIntoViewIfNeeded();
      await shot(settings, "devices-list");
      await remove.click();
      const confirm = settings.getByRole("group", { name: `Remove ${deviceName}?` });
      await confirm.waitFor();
      await shot(settings, "devices-remove-confirm");
      await confirm.getByRole("button", { name: "Cancel" }).click();
      await remove.click();
      await confirm.getByRole("button", { name: "Remove", exact: true }).click();
      await confirm.waitFor({ state: "detached" });
      await remove.waitFor({ state: "detached" });
      await page.getByRole("heading", { name: `This ${thing} was removed` }).waitFor();
      assert.equal(new URL(page.url()).searchParams.has("removed"), false);
      assert.equal(await page.evaluate(async () => (await fetch("/api/me")).status), 401);
      await shot(page, "removed");
      await page.getByRole("button", { name: `Add this ${thing}` }).waitFor();

      await settings.route("**/api/devices", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const response = await route.fetch();
        const issued = await response.json();
        await route.fulfill({ response, json: { ...issued, expiresAt: Date.now() + 1500 } });
      });
      await settings.getByRole("button", { name: "Add a device", exact: true }).click();
      await settings.getByText("That code expired").waitFor();
      await shot(settings, "devices-expired");
      await settings.getByRole("button", { name: "Cancel" }).click();
      await settings.unroute("**/api/devices");

      await settings.goto(new URL("/usage", server.url).href);
      const waits = settings.locator("section.wait-timings");
      await waits.waitFor();
      await waits.scrollIntoViewIfNeeded();
      await shot(settings, "usage-waits");
      assert.deepEqual(errors, []);
      console.log(
        `ok ${mode}: ${width} ${theme}, ${qr ? "QR link" : "manual code"}, enroll, passkey sign-in, chat, remove, signed out`,
      );
      await context.close();
    }
    if (!useAccess) await firefoxShots(server.url);
  } finally {
    await browser.close();
    proxy.close();
    await server.stop(true);
    await chitti.close();
    devices.close();
    rmSync(home, { recursive: true, force: true });
  }
}

async function firefoxShots(local: URL) {
  const browser = await firefox.launch({ headless: true });
  try {
    for (const theme of ["light", "dark"] as const) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: theme });
      context.setDefaultTimeout(10_000);
      await context.addInitScript(() => {
        localStorage.setItem("chitti-theme", "system");
        localStorage.setItem("chitti-glass", "bubble");
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.name));
      const shot = (screen: string) => page.screenshot({ path: join(report, `firefox-390-${theme}-${screen}.png`) });
      await page.route("**/api/me", (route) => route.fulfill({ status: 401, body: "Sign in to Chitti." }));
      await page.goto(new URL("/device-sign-in.html", local).href);
      await page.getByRole("heading", { name: "Sign in to Chitti" }).waitFor();
      await shot("sign-in");
      await page.goto(new URL("/device-sign-in.html?removed=1", local).href);
      await page.getByRole("heading", { name: "This phone was removed" }).waitFor();
      await shot("removed");
      await page.getByRole("button", { name: "Add this phone" }).click();
      await page.getByLabel("Code", { exact: true }).fill("abcd");
      await shot("enroll");
      await page.unroute("**/api/me");
      await page.goto(new URL("/settings", local).href);
      const devicesSection = page.locator("section.devices");
      await devicesSection.getByRole("button", { name: "Add a device", exact: true }).click();
      await page.getByRole("img", { name: "Scan to add a device" }).waitFor();
      await devicesSection.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: join(report, `firefox-390-${theme}-devices-code.png`),
        mask: [page.locator("code"), page.getByRole("img", { name: "Scan to add a device" })],
        maskColor: "#77746f",
      });
      await page.goto(new URL("/usage", local).href);
      const waits = page.locator("section.wait-timings");
      await waits.waitFor();
      await waits.scrollIntoViewIfNeeded();
      await shot("usage-waits");
      assert.deepEqual(errors, []);
      console.log(`ok firefox: 390 ${theme}, sign-in, removed, enroll, devices code, wait times with bubble glass`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

await drive(false);
await drive(true);
