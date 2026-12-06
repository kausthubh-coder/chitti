import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { join } from "node:path";
import { customFetch, exportJWK, generateKeyPair, SignJWT } from "jose";
import { chromium, type Locator, type Page } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { openDeviceStore } from "../../apps/server/src/devices/deviceStore.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { ACCESS_ASSERTION, cloudflareAccessWhoIs, trustLocal } from "../../apps/server/src/http/whoIs.ts";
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

async function localProxy(target: URL, home: string, assertion: string | null) {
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
    "x-chitti-client-ip": "192.0.2.10",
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
    CHITTI_TRUST_LOCAL: "1",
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
  const devices = openDeviceStore(join(home, "web-devices.sqlite"), host);
  const server = startHttp({
    ...config,
    port: 0,
    chitti,
    whoIs: trustLocal,
    publicIngress: {
      devices,
      access: config.access
        ? cloudflareAccessWhoIs(config.access, { [customFetch]: async () => Response.json({ keys: [jwk] }) })
        : null,
    },
  });
  const proxy = await localProxy(server.url, home, assertion);
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: [`--host-resolver-rules=MAP ${host}:443 127.0.0.1:${proxy.port}`, "--ignore-certificate-errors"],
  });
  try {
    assert.equal((await fetch(new URL("/api/health", server.url))).status, 200);
    for (const scenario of useAccess ? [scenarios[0]] : scenarios) {
      const { width, height, theme, qr } = scenario;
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

      await settings.goto(new URL("/settings", server.url).href);
      await settings.getByRole("button", { name: "Add a device", exact: true }).click();
      const codeOutput = settings.locator("code");
      const qrImage = settings.getByRole("img", { name: "Scan to add a device" });
      await qrImage.waitFor();
      await codeOutput.scrollIntoViewIfNeeded();
      await shot(settings, "settings-code", [codeOutput, qrImage]);
      const code = (await codeOutput.textContent())!;
      assert.equal(code.length, 19);
      const chatUrl = `${origin}/b/errands`;
      await page.goto(chatUrl);
      const signIn = page.getByRole("heading", { name: "Sign in to Chitti" });
      await signIn.waitFor();
      await shot(page, "sign-in");
      const add = width === 390 ? "Add this phone" : "Add this device";
      if (qr) {
        const link = await settings.getByRole("link", { name: "Open enrollment link" }).getAttribute("href");
        if (!link) throw new Error("Settings had no enrollment link");
        await page.goto(link);
        if ((await page.getByLabel("Code", { exact: true }).inputValue()) !== code)
          throw new Error("Enrollment link did not fill the code");
        assert.equal(new URL(page.url()).hash, "");
      } else {
        await page.getByRole("button", { name: add }).click();
        await page.getByLabel("Code", { exact: true }).fill(code);
      }
      const deviceName = width === 390 ? "My phone" : "My laptop";
      await page.getByLabel("Device name").fill(deviceName);
      await shot(page, "enroll", [page.getByLabel("Code", { exact: true })]);
      const enrollment = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/device-auth/enroll/verify");
      await page.getByRole("button", { name: "Create a passkey" }).click();
      assert.equal((await enrollment).status(), 200);
      await page.waitForURL((url) => url.pathname !== "/device-sign-in");
      assert.equal((await context.cookies(origin)).filter((cookie) => cookie.name === COOKIE).length, 1);

      await context.clearCookies({ name: COOKIE });
      await page.goto(chatUrl);
      await signIn.waitFor();
      const signedIn = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/device-auth/sign-in/verify");
      await page.getByRole("button", { name: "Use a passkey" }).click();
      assert.equal((await signedIn).status(), 200);
      await page.waitForURL(chatUrl);
      const session = (await context.cookies(origin)).find((cookie) => cookie.name === COOKIE);
      assert.deepEqual(
        { httpOnly: session?.httpOnly, secure: session?.secure, sameSite: session?.sameSite, path: session?.path },
        { httpOnly: true, secure: true, sameSite: "Strict", path: "/" },
      );
      const composer = page.getByLabel("Message errands");
      const message = `Checking in from my ${width === 390 ? "phone" : "laptop"} (${theme}).`;
      await composer.fill(message);
      await composer.press("Enter");
      await page.locator(".msg:not(.me)", { hasText: `Got it: ${message}` }).waitFor();
      await shot(page, "chat");

      await settings.reload();
      const remove = settings.getByRole("button", { name: `Remove ${deviceName}` });
      await remove.scrollIntoViewIfNeeded();
      await shot(settings, "settings-device");
      await remove.click();
      await remove.waitFor({ state: "detached" });
      await signIn.waitFor();
      assert.equal(await page.evaluate(async () => (await fetch("/api/me")).status), 401);
      assert.deepEqual(errors, []);
      await shot(page, "removed");
      console.log(
        `ok ${mode}: ${width} ${theme}, ${qr ? "QR link" : "manual code"}, enroll, passkey sign-in, chat, remove, signed out`,
      );
      await context.close();
    }
  } finally {
    await browser.close();
    proxy.close();
    await server.stop(true);
    await chitti.close();
    devices.close();
    rmSync(home, { recursive: true, force: true });
  }
}

await drive(false);
await drive(true);
