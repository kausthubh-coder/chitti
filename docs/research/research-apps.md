# Chitti web, PWA and Android packaging research

Research date: 2026-10-24. All linked sources were accessed on that date. Page revision dates are included where verified; otherwise the citation uses the access date. This is documentation and source research, not a test on Kausthubh's Pixel 9 Pro or his running Tailscale Service.

## Recommendation

Build Chitti as an HTTPS web app and PWA, and use Bubblewrap to produce a signed TWA APK from that same hosted app. This preserves browser WebAuthn and Web Push without native authentication or Firebase integration. Gate the APK release on a clean-install test of Digital Asset Links verification on the actual Pixel while connected to Tailscale. Current Chromium source supports device-side retrieval of the association file; private hosting is not, by itself, proof that TWA verification must fail.

If that test fails on the installed Chrome version, the APK still opens as a Custom Tab with browser UI. That is a functional fallback, but it does not satisfy a promise of a chrome-free app window. A Capacitor APK with bundled assets, native FCM and a biometric signing plugin is the alternative if native control matters more than keeping the browser authentication path. It needs additional platform code and does not automatically solve private-domain passkey association.

The recommendation follows Chrome's description of TWAs as browser-rendered web content and its documented Custom Tab fallback. See [TWA overview, updated 2020-02-04](https://developer.chrome.com/docs/android/trusted-web-activity) and the device-side source evidence in section 2.

## 1. Android Chrome PWA at the HTTPS tailnet name

### Installability and secure context

Use `https://chitti.taile36082.ts.net` as the canonical app origin, manifest start URL, notification destination and authentication origin. A valid HTTPS certificate makes it eligible for secure-context APIs even though the server is reachable only through a VPN. Public inbound reachability is not part of the secure-context test. Tailscale explicitly documents that its encrypted network alone does not make an HTTP URL look secure to browser APIs. [Tailscale HTTPS, last validated 2025-12-10](https://tailscale.com/docs/how-to/set-up-https-certificates); [W3C Secure Contexts, accessed 2026-10-24](https://www.w3.org/TR/secure-contexts/).

Chrome's published criteria for install promotion and `beforeinstallprompt` are:

- HTTPS and an app that is not already installed.
- A manifest with `name` or `short_name`, 192px and 512px icons, `start_url`, and an accepted app-style `display` value. Use `standalone`.
- `prefer_related_applications` absent or false.
- Chrome's engagement heuristics, currently documented as a prior click/tap and sufficient viewing time.

These are promotion criteria, not a guarantee that the browser will immediately show a prompt. Chrome also permits manual installation outside these criteria. A service worker with a fetch handler is absent from the current criteria list, but Chitti needs a service worker for push and should provide an offline/reconnection screen. [web.dev install criteria, updated 2024-09-19](https://web.dev/articles/install-criteria).

Service workers require a secure context; `http://chitti/` is not the localhost exception. Make that short URL redirect to the canonical HTTPS URL before rendering the app. If plain HTTP must continue serving a full page, that page cannot offer equivalent passkey, service-worker and push functionality. Separate origins also have separate browser storage and permissions. [Chromium service-worker security FAQ, accessed 2026-10-24](https://www.chromium.org/Home/chromium-security/security-faq/service-worker-security-faq/); [WebAuthn origin rules, W3C recommendation dated 2026-08-25](https://w3c.github.io/webauthn/#relying-party-identifier).

Unknown: the exact installed experience for this private origin. Chrome can use a remote WebAPK minting service. The documentation describes fallback to a shortcut when minting is unavailable or requirements are unmet, but does not establish that this particular tailnet-only site will receive a WebAPK. Test standalone launch and notification-click routing on the Pixel rather than equating any home-screen icon with a minted APK. The separately built Bubblewrap APK does not depend on PWA WebAPK minting. [web.dev PWA installation, accessed 2026-10-24](https://web.dev/learn/pwa/installation).

### Web Push

Yes, the documented Web Push architecture is compatible with a tailnet-only HTTPS application. The browser subscribes through its push service and gives Chitti a `PushSubscription`, including an internet push endpoint and encryption keys. Chitti's backend sends an outbound encrypted Web Push request to that endpoint. The service delivers to the browser, which dispatches a service-worker push event. It does not deliver by opening an inbound connection to Chitti's private web server. Applying this architecture to the Mac is an inference from the protocol, not a measured tailnet test. [web.dev how push works, accessed 2026-10-24](https://web.dev/articles/push-notifications-how-push-works).

For Google Chrome, FCM supplies the push transport. The phone needs internet access to Google's push infrastructure, and the Mac needs outbound access to the subscription endpoint. Standard Web Push with VAPID does not require Kausthubh to create a Firebase project, use the Firebase JavaScript SDK, or obtain `google-services.json`. Those are different from native FCM setup. [web.dev push FAQ, accessed 2026-10-24](https://web.dev/articles/push-notifications-faq). Its displayed update date is 2014-10-07 despite discussing later FCM changes, so that metadata is inconsistent; use the protocol explanation, not that date as evidence of freshness.

The phone needs Tailscale connectivity to initially load/register Chitti and to fetch pending approval details or submit a decision. A push containing sufficient display data can arrive through FCM while Chitti's private origin is unreachable; a subsequent fetch to Chitti will fail until the tunnel returns. This is an architectural inference. Notifications still require user permission, an active subscription and OS/browser delivery eligibility. Push is a wake-up/attention mechanism, not a guaranteed deadline or approval record. Keep approval requests on the backend and fetch their authoritative state when the app opens.

### WebAuthn and passkeys

Use `rpId: "chitti.taile36082.ts.net"`, without scheme or path, and validate `https://chitti.taile36082.ts.net` as the browser origin on the backend. This RP ID equals the calling host and is eligible under WebAuthn's HTTPS/domain rules. Those rules do not require a publicly reachable application server. A browser-origin WebAuthn ceremony does not require associating an Android package with the site. [WebAuthn RP ID definition, recommendation dated 2026-08-25](https://w3c.github.io/webauthn/#relying-party-identifier).

`ts.net` is on the Public Suffix List; the current list also has `*.c.ts.net`. It does not list the proposed full Chitti hostname as a suffix. Do not use `ts.net` itself as the RP ID. The suffix entry does not disqualify a host beneath it. Prefer the exact Chitti hostname over a broader tailnet scope. [Public Suffix List, Tailscale entries, accessed 2026-10-24](https://raw.githubusercontent.com/publicsuffix/list/master/public_suffix_list.dat).

For an approval, show the payee and amount, require user verification, and bind a fresh server challenge to the action, expiry and account. Verify and consume it once. A passkey assertion authenticates the user; it does not provide a trusted payment-details display. Verification can use a device credential instead of biometrics. These are design requirements, not implemented behavior. [WebAuthn specification, dated 2026-08-25](https://w3c.github.io/webauthn/).

## 2. APK option A: Bubblewrap Trusted Web Activity

### Package and association requirements

Bubblewrap creates an Android launcher project for the existing PWA. Build tools need to reach its manifest and assets, so run initialization on a tailnet-connected machine. Set the HTTPS launch URL, choose an Android package ID, create and preserve a release signing keystore, then build and sideload the signed APK. Its CLI provides initialization, build and install commands; Play publication is optional. [Bubblewrap repository and CLI documentation, accessed 2026-10-24](https://github.com/GoogleChromeLabs/bubblewrap).

Serve `https://chitti.taile36082.ts.net/.well-known/assetlinks.json` with the `delegate_permission/common.handle_all_urls` relation, the exact package ID and SHA-256 fingerprint of the certificate that signed the installed APK. Configure the corresponding website association in the Android package. Use a direct HTTPS JSON response without login, redirects or browser cookies as a prerequisite. Tailscale access rules can still restrict network access. A debug signature and release signature are different associations. [Chrome quick start, updated 2019-08-28](https://developer.chrome.com/docs/android/trusted-web-activity/quick-start).

### Who fetches and verifies the file?

Chrome says the browser verifies the association at TWA launch. The important implementation evidence is Chromium's `DigitalAssetLinksHandler`: it constructs the origin's `/.well-known/assetlinks.json` URL and downloads it using the browser-process URL loader, omitting cookies and client certificates. `OriginVerifier` invokes that handler to check the package and certificate relationship. This is direct device/browser fetching, not an obligatory call to Google's public Digital Asset Links API. [Pinned Chromium handler source, commit ec061f6 dated 2026-08-13](https://github.com/chromium/chromium/blob/ec061f64837d9e2558cf0fb8c714dca46efd106e/components/content_relationship_verification/digital_asset_links_handler.cc); [Chromium OriginVerifier source, accessed 2026-10-24](https://chromium.googlesource.com/chromium/src/+/main/components/content_relationship_verification/origin_verifier.cc).

Therefore, a Pixel whose Chrome traffic reaches the tailnet can plausibly verify the private file. Google's external DAL test API cannot reach a private tailnet host, but its failure is not proof that this device-side TWA path fails. This conclusion is source-based and must be checked against the actual installed browser build. No Pixel/Chrome version was supplied or tested. Do not assume every TWA provider, Android App Links verifier or passkey provider uses the same network path.

On failed verification, Chrome shows a Custom Tab, including its URL bar. Navigating outside verified origins also reveals browser UI. Do not use development flags that disable verification as release evidence. [Chrome TWA quick start, updated 2019-08-28](https://developer.chrome.com/docs/android/trusted-web-activity/quick-start); [multi-origin TWAs, accessed 2026-10-24](https://developer.chrome.com/docs/android/trusted-web-activity/multi-origin).

### Push and passkeys inside the TWA

The TWA runs in the browser, so use the same service worker, PushSubscription, VAPID sender and browser WebAuthn code as the PWA. This follows from the browser-rendered TWA architecture, rather than an embedded WebView capability. Browser passkeys remain scoped to the HTTPS web origin. The APK's DAL requirement establishes fullscreen trust; do not replace browser authentication with a native Credential Manager call merely because it is packaged. [TWA overview, updated 2020-02-04](https://developer.chrome.com/docs/android/trusted-web-activity).

Chrome supports notification delegation through a `TrustedWebActivityService`: notifications for a verified site can use the app's Android permission and presentation. Android's notification permission and the generated helper/service configuration must be checked during packaging. A TWA does not inherently need the Capacitor FCM plugin, a Firebase project or `google-services.json`. [Chromium permission-delegation documentation, accessed 2026-10-24](https://chromium.googlesource.com/chromium/src/+/HEAD/chrome/android/java/src/org/chromium/chrome/browser/browserservices/permissiondelegation/README.md).

## 3. APK option B: Capacitor or a native WebView shell

### Hosted URL versus bundled assets

Capacitor can load an external URL, but its official `server.url` configuration explicitly describes live reload and says it is not intended for production. Prefer packaging the same frontend build as local assets and connecting it to Chitti's HTTPS/WSS backend. The APK then has its own local origin and storage, so plan API authentication, CORS and WebSocket origin checks. Do not assume its `localhost` origin can claim the tailnet RP ID in an ordinary browser-style WebAuthn call. A custom native WebView shell can load the remote HTTPS URL, but must manage its own navigation restrictions and native bridge. [Capacitor configuration, accessed 2026-10-24](https://capacitorjs.com/docs/config).

### Push

Use native push rather than assuming a WebView implements Chrome's background Web Push pipeline. Capacitor's official Push Notifications plugin uses the FCM SDK on Android. Create a Firebase project, register the Android package, place its `google-services.json` in the app module, request notification permission and register the token with Chitti. The plugin supplies the native SDK integration. [Capacitor Push Notifications, accessed 2026-10-24](https://capacitorjs.com/docs/apis/push-notifications).

The Mac sends native FCM messages using server-side authorization; `google-services.json` is client configuration, not a server sending credential. Store the sending credentials on the backend. The delivery route remains outbound Mac-to-FCM and FCM-to-phone; opening the approval still requires the tailnet. [FCM Android setup, accessed 2026-10-24](https://firebase.google.com/docs/cloud-messaging/android/client); [FCM sending authorization, accessed 2026-10-24](https://firebase.google.com/docs/cloud-messaging/auth-server).

### Passkeys and WebAuthn in WebView, status in 2026

Android now officially documents WebView integration with Credential Manager. Feature-detect `WebViewFeature.WEB_AUTHENTICATION`, explicitly enable `WebSettingsCompat.setWebAuthenticationSupport(..., WEB_AUTHENTICATION_SUPPORT_FOR_APP)`, and check that WebView accepted the setting. The documentation requires Digital Asset Links and says conditional mediation is unsupported. This is not automatic support in every installed WebView or a guarantee that Capacitor enables it. The page's prose references version 1.12.0 while its sample uses AndroidX WebKit 1.14.0; select compatible dependencies and use the runtime feature check instead of deriving support from that prose alone. [Android WebView authentication, updated 2026-02-26](https://developer.android.com/identity/sign-in/credential-manager-webview).

The WebKit source defines support as disabled by default. App mode allows the embedding app's associated relying parties. Browser mode is intended for privileged browser applications; it is not a general-purpose bypass for Chitti. [AndroidX WebSettingsCompat source, accessed 2026-10-24](https://android.googlesource.com/platform/frameworks/support/+/ded992faa29a440cedb4939d474bfb4dbf551d25/webkit/webkit/src/main/java/androidx/webkit/WebSettingsCompat.java).

The private-host caveat is material: Android's native Credential Manager prerequisites explicitly say to permit Google to retrieve the association file. A tailnet-only file does not meet that documented requirement. Native passkeys, a native passkey plugin and WebView's app-mode passkeys must therefore be treated as unproven for this exact private RP. Do not infer success from TWA's direct verification. [Credential Manager prerequisites, accessed 2026-10-24](https://developer.android.com/identity/credential-manager/prerequisites).

### Biometric plugin alternative

A Capacitor plugin or a small native bridge can use AndroidX `BiometricPrompt`. This avoids web-domain association for the biometric operation. For server-verifiable approvals, enroll an Android Keystore public key with Chitti, require per-use authentication for its private key and sign an action-bound challenge. Verify the signature on the Mac. A plugin that merely returns `authenticated: true` is a local UI gate, not a server-verifiable passkey assertion. Plugin selection and implementation remain open; no third-party plugin was validated in this research. [Android biometric guide, accessed 2026-10-24](https://developer.android.com/identity/sign-in/biometric-auth); [BiometricPrompt cryptographic API, accessed 2026-10-24](https://developer.android.com/reference/android/hardware/biometrics/BiometricPrompt).

That alternative changes the authentication mechanism. If “WebAuthn inside the APK” is a hard requirement, it is not an equivalent substitute. A browser authentication activity is another possible design, but changes the requested inside-app flow.

## 4. One-time setup and release gates

For the recommended PWA plus TWA:

1. Keep the Tailscale Service name and canonical HTTPS hostname stable. Enable tailnet HTTPS, ensure certificate renewal and grant the Pixel access to the Service. Make `http://chitti/` redirect to HTTPS. Tailscale Services documents automatic certificate provisioning for its HTTPS configuration. [Tailscale Services, accessed 2026-10-24](https://tailscale.com/docs/features/tailscale-services).
2. Add the web manifest, icons, service worker, notification permission UI, VAPID key pair, stored push subscriptions and server sender. No Firebase project is required for standards-based browser push.
3. Implement WebAuthn registration and fresh, action-bound approval assertions with the exact RP ID. Keep an enrollment/recovery route if the phone or passkey is lost.
4. Generate the Bubblewrap Android project in the same repository, choose the package ID and create a backed-up release keystore. Publish the correct DAL statement and configure notification delegation. Sign every APK update with the same key. [Android app signing, accessed 2026-10-24](https://developer.android.com/studio/publish/app-signing).
5. Sideload the signed APK through ADB or allow installation from the selected download source. A Play Store listing and Play billing are unnecessary. Android documents distribution from a private server. Its 2026 developer-verification rollout has regional rules, so do not equate “no Play listing” with “no distribution requirements anywhere”; inspect the phone's region and installer if affected. [Alternative distribution, updated 2026-02-26](https://developer.android.com/distribute/marketing-tools/alternative-distribution); [2026 verification timeline, accessed 2026-10-24](https://developer.android.com/developer-verification).
6. Before calling this shipped, test a fresh APK install with empty verification cache and no verification-bypass flags. Confirm fullscreen launch, passkey creation/use, background notification delivery and notification-to-approval routing. Repeat after a tunnel disconnect/reconnect. Confirm a challenge cannot authorize a changed amount, different payee or second execution. These tests have not run.

The web frontend remains one implementation. The TWA adds Android packaging configuration, signing and a helper service, rather than a second UI. If Capacitor is chosen, the same UI can still be shared, but native push and authentication adapters become part of that codebase.

## 5. Browser streaming and full remote desktop

These needs do not force a native wrapper. Chrome/TWA can render streamed browser frames over WSS or receive video over WebRTC. WebRTC still needs signaling and a working media route. A Tailscale HTTPS Service proxy is not automatically a WebRTC UDP media relay. Exchange reachable host/media endpoints or provide an appropriate relay, and test the actual ICE route from the Pixel. Do not assume tailnet connectivity guarantees browser WebRTC candidates will connect. [web.dev WebRTC architecture, accessed 2026-10-24](https://web.dev/articles/webrtc-basics).

noVNC is a JavaScript VNC client and uses WebSockets. Its server side needs a WebSocket-capable VNC endpoint or a bridge such as websockify. Prefer serving the client and a WSS proxy under Chitti's canonical origin. Keep any unencrypted local VNC hop on the host/private backend. The HTTPS page should not connect to a plain `ws://` endpoint. Mobile keyboard, touch, clipboard and reconnect behavior require actual-device checks. [noVNC official repository, accessed 2026-10-24](https://github.com/novnc/noVNC).

## Evidence limits

- Confirmed from official docs/source: HTTPS secure-context eligibility, browser push transport architecture, RP ID rules and current PSL entries, direct Chromium DAL fetching, TWA verification fallback, Capacitor's native FCM requirements, and documented WebView WebAuthn enablement.
- Source-based inference: the Mac can send standards push while private, and the Pixel can directly verify a tailnet-hosted TWA association file when its installed Chrome uses the inspected path.
- Unknown until tested: the Pixel's Chrome/WebView versions, private-origin PWA WebAPK minting, clean-install TWA verification, notification delegation/routing, native passkey-provider behavior on the private RP, and the actual WebRTC/noVNC network paths.
- No public exposure, Firebase project, keystore, APK, app code or deployment was created by this research. Only this report was written.
