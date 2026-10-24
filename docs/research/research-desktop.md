# Browser desktop and concurrent agent desktops

Research date: 2026-10-24. Target supplied by Kausthubh: M4 Mac mini, 16 GB unified memory, macOS 26.4, signed in as `dabot`, Screen Sharing on TCP 5900, Jump Desktop Connect installed. Those machine facts were supplied, not inspected.

Recommendation: embed noVNC 1.7.0 behind the app's authenticated WebSocket gateway over Tailscale. Enforce human takeover in that gateway and the agent action broker. Start with the host plus one macOS VM when native Mac apps are needed; prefer an ARM64 Linux browser desktop when the second task only needs Chrome. Two small macOS VMs are a testable configuration, not a proven capacity claim for this 16 GB machine.

All linked sources below are official documentation or maintainer repositories, checked on 2026-10-24. Where a page has no publication/update date, the date is an access date, not an invented release date. Commands are proposed commands for the Mac, not commands run during this research. No latency, throughput, RAM use, Android usability, or VM workload was measured.

## 1. noVNC in front of macOS Screen Sharing

### Authentication and versions

Apple still documents VNC compatibility and the optional "VNC viewers may control screen with password" setting in its Tahoe 26 guide. Screen Sharing and Remote Management cannot both be enabled. For account authentication, restrict access to `dabot` or another explicitly allowed account. [Apple's Tahoe Screen Sharing setup, accessed 2026-10-24](https://support.apple.com/guide/mac-help/turn-screen-sharing-on-or-off-mh11848/26/mac/26).

noVNC supports Apple's Diffie-Hellman/ARD authentication, RFB security type 30, using a username and password. It also supports classical VNC password authentication, security type 2. ARD authentication first shipped in stable **1.4.0 on 2023-01-20**, not 1.6. Version **1.7.0, released 2026-04-28**, is the current stable release shown by the maintainer. Dates were checked against GitHub's release API as well as release pages. [1.4.0 release](https://github.com/novnc/noVNC/releases/tag/v1.4.0), [1.7.0 release](https://github.com/novnc/noVNC/releases/tag/v1.7.0), [1.7.0 authentication implementation](https://github.com/novnc/noVNC/blob/v1.7.0/core/rfb.js).

Use ARD account login first. A separately configured VNC password is a compatibility fallback. Classical VNC uses only eight password bytes and does not encrypt the entire session. Keep TCP local or inside the tailnet, and use HTTPS/WSS. Newer Apple methods are not implied by type-30 support. Methods advertised by this host remain unverified. [noVNC authentication code](https://github.com/novnc/noVNC/blob/v1.7.0/core/rfb.js), [DES key implementation](https://github.com/novnc/noVNC/blob/v1.7.0/core/crypto/des.js).

### Proxy and exact launch commands

The browser cannot open raw TCP 5900. `noVNC -> WebSocket -> websockify -> TCP 5900` is the straightforward path. `utils/novnc_proxy` is a launcher for websockify with a small static web server, not an independent built-in VNC protocol proxy. websockify passes RFB bytes; it does not translate ARD authentication or transcode the picture. Your app can implement the same binary WebSocket/TCP bridge instead, which is useful for leases and authentication. A normal HTTP reverse proxy alone does not convert arbitrary WebSockets to raw VNC TCP. [noVNC 1.7 launcher source](https://github.com/novnc/noVNC/blob/v1.7.0/utils/novnc_proxy), [websockify maintainer README, accessed 2026-10-24](https://github.com/novnc/websockify).

Exact standalone proof-of-connection setup, in a Mac terminal as `dabot`, with Git and Python 3 installed:

```sh
mkdir -p /Users/dabot/dev/desktop-bridge
cd /Users/dabot/dev/desktop-bridge
git clone --branch v1.7.0 --depth 1 https://github.com/novnc/noVNC.git
python3 -m venv .venv
.venv/bin/python -m pip install websockify
.venv/bin/websockify --web /Users/dabot/dev/desktop-bridge/noVNC 127.0.0.1:6080 127.0.0.1:5900
```

The final line is the actual server launch. Leave it running. In another terminal, assuming the Tailscale CLI is installed and HTTPS is enabled for the tailnet:

```sh
tailscale serve status
tailscale serve --bg --https=6080 http://127.0.0.1:6080
```

Open the HTTPS URL printed by Serve, with this path and query:

```text
/vnc.html?autoconnect=1&resize=scale&path=websockify
```

For example, use the printed MagicDNS certificate name, not an invented `mac-mini` hostname or an HTTPS IP address. Serve provisions TLS and exposes this only within the tailnet; do not enable Funnel. Inspect existing Serve configuration first and choose an unused frontend port if 6080 is already configured. The Python listener binds only loopback. This proof setup still relies on macOS VNC authentication; the product should place app authentication and the control lease in front of the WebSocket upgrade. [Tailscale Serve command reference, accessed 2026-10-24](https://tailscale.com/docs/reference/tailscale-cli/serve).

Alternative launch from a noVNC checkout, when websockify is installed on `PATH`:

```sh
./utils/novnc_proxy --listen 127.0.0.1:6080 --vnc 127.0.0.1:5900
```

Use the same HTTPS frontend. This is equivalent in purpose to the explicit websockify command, not an additional required proxy. Do not put credentials in URLs. Pin the resolved websockify dependency before deploying; the setup above intentionally does not invent a current package version.

### Clipboard, sizing, and Android touch

| Capability | What is established | Product implication |
| --- | --- | --- |
| Clipboard | noVNC has text clipboard events and `clipboardPasteFrom`. Its shipped 1.7 UI uses a clipboard text area. Full Unicode requires compatible server extensions; standard VNC clipboard interoperability can be limited. | Include explicit Send/Copy buttons. Test Unicode, line breaks, and both directions against Apple's server. Do not promise file/image clipboard or automatic Android clipboard sync. |
| Scaling | `scaleViewport` scales the existing framebuffer locally; `clipViewport` and `dragViewport` allow panning. `resizeSession` requests a remote resize. | Default to fit, with a readable-size/pan toggle. Apple accepting a remote resize is a separate, unverified server capability. |
| Keyboard | The noVNC UI can open a software keyboard and send special keys. | Retain an explicit keyboard button and Command/Option/Control/Escape controls. Android Chrome/PWA/WebView keyboard and IME behavior needs device testing. |

[noVNC 1.7 API, accessed 2026-10-24](https://github.com/novnc/noVNC/blob/v1.7.0/docs/API.md), [shipped 1.7 UI clipboard and keyboard implementation](https://github.com/novnc/noVNC/blob/v1.7.0/app/ui.js).

The gesture implementation maps one-finger tap to left-click, two-finger tap to right-click, three-finger tap to middle-click, and two-finger drag to scrolling. A one-finger drag sends a drag unless viewport-drag mode is enabled. Long press supports right-button behavior. Pinch sends Control-plus-wheel to the remote application; it is not a guarantee of local viewer zoom or native Mac trackpad pinch semantics. These are source-defined mappings, not results from a Pixel 9 Pro test. [noVNC 1.7 gesture dispatch](https://github.com/novnc/noVNC/blob/v1.7.0/core/rfb.js).

### Encoding and performance

Do not equate a noVNC connection with Jump Fluid or Apple High Performance Screen Sharing. The server selects an encoding supported by both endpoints. noVNC supports Tight, ZRLE, raw, Hextile, and others. **It also supports H.264 since 1.6.0, released 2025-03-12**, so saying "noVNC only does Tight/ZRLE" is outdated. That does not establish compatibility with Apple's proprietary accelerated screen-sharing stream. websockify does no video conversion. [noVNC 1.6 release](https://github.com/novnc/noVNC/releases/tag/v1.6.0), [encoding list](https://github.com/novnc/noVNC/blob/v1.6.0/README.md).

Unknown: which encoding the Mac mini actually negotiates, whether its server offers Tight/ZRLE to this client, and resulting responsiveness over direct versus relayed Tailscale. No defensible FPS, latency, CPU, or bandwidth comparison is available for this setup. Treat noVNC as the integration-first choice, then verify scrolling, text entry, video, and phone interaction before claiming a Jump-like experience.

### macOS 15/26 compatibility changes

Apple's Tahoe guide still explicitly supports VNC. I found no primary-source basis for claiming that all Sequoia or Tahoe Screen Sharing connections are broken with noVNC. A maintainer-repo report dated 2025-02-28 describes a Safari 18.3/macOS 15.3.1 **client-side** "Script error" against Linux containers; it is not evidence of Apple's VNC server breaking. [noVNC issue 1940](https://github.com/novnc/noVNC/issues/1940).

There is a concrete later authentication change to account for: Apple released **26.6.1 on 2026-08-06** to fix Screen Sharing authentication state management, CVE-2026-65400. Apple's advisory does not specify a noVNC regression or a changed ARD key size. Reports of other clients failing after 26.6 cannot establish that noVNC fails. Re-test the actual authentication path after OS updates; do not recommend weakening authentication as a presumed fix. The supplied 26.4 machine predates this documented fix, so update it to a supported patched release before relying on unattended remote access. [Apple security advisory, published 2026-08-06](https://support.apple.com/en-us/148170).

## 2. Browser alternatives

| Option | What it offers | Fit for this app |
| --- | --- | --- |
| noVNC + gateway | Embeddable JavaScript RFB client and a small WebSocket/TCP bridge. | Recommended for self-hosted, tailnet-only host-screen control. You own authentication, mobile controls, leases, and reconnect behavior. |
| Apache Guacamole | Browser client, web application, and native `guacd` protocol gateway. Supports VNC, RDP, SSH and centralized access. | Good when a multi-host portal and account administration justify the extra services. It still uses the Mac's VNC server, not Apple's High Performance protocol. |
| KasmVNC | Linux desktop/application server with its own browser client and protocol extensions. | Useful inside a Linux guest. It is not a supported macOS server or a drop-in proxy for Apple's 5900. |
| Apple High Performance Screen Sharing | Apple's native Mac-to-Mac mode with virtual displays, audio, and accelerated transport. | No documented browser client. One or two virtual displays do not create two independent operating-system desktops for agents. |
| Jump browser | `https://app.jumpdesktop.com`, already compatible with a suitably updated installed Connect host. | Strong immediate link-out option. Hosted Jump service, not the recommended self-hosted embedded foundation. |

Sources, accessed 2026-10-24: [Guacamole 1.6 architecture](https://guacamole.apache.org/doc/gug/guacamole-architecture.html), [KasmVNC maintainer README](https://github.com/kasmtech/KasmVNC), [Apple screen-sharing modes](https://support.apple.com/guide/mac-help/screen-sharing-type-options-on-mac-mchl1883115d/mac), [Jump browser documentation](https://docs.jumpdesktop.com/viewer/browser/).

Guacamole documents a VNC username field for servers such as Apple's, and a password field. Its exact ARD capability depends on the linked VNC implementation/build, so test the deployed `guacd` rather than assuming protocol parity with noVNC. Its manual documents clipboard encoding choices. Its phone UI supports relative touchpad mode, two-finger right-click, scrolling, pinch-to-scale, and an on-screen keyboard. [Guacamole VNC configuration](https://guacamole.apache.org/doc/gug/configuring-guacamole.html), [touch interface](https://guacamole.apache.org/doc/gug/using-guacamole.html), both manual v1.6.0, accessed 2026-10-24.

Apple's High Performance mode requires Apple silicon Macs on Sonoma 14 or later and UDP connectivity, permits only one High Performance session per Mac, and can blank physical displays for the active user's session. It is therefore not the answer to two independent simultaneous Mac desktops. Apple's current page is a living document; version-specific behavior on 26.4 was not tested. [Apple mode requirements](https://support.apple.com/guide/mac-help/screen-sharing-type-options-on-mac-mchl1883115d/mac).

Jump officially says browser access is free with any Jump account and requires Connect 7+ on Mac/Windows. It documents phone controls, audio, and clipboard permissions. Browser limitations include no file transfer, microphone input, USB redirection, observe mode, or privacy mode. You can link to its dashboard or an officially generated sharing link. I found no supported iframe/embed SDK or permission to white-label the browser client; frame headers and cookie behavior were not tested. Treat embedding as unknown, not supported. Hosted login/coordination also means this is not a wholly tailnet-only self-hosted service. [Jump browser client](https://docs.jumpdesktop.com/viewer/browser/).

## 3. Pause agents while Kausthubh controls a desktop

### Available signals

| Signal | Reliability and meaning |
| --- | --- |
| App control lease | Authoritative if every agent action and browser input reaches an enforcing broker. Viewing and controlling must be separate states. |
| noVNC `connect` / `disconnect` events | Real connection lifecycle signals, not proof that a human is entering input. Use for presence/UI, not automatic unrestricted resumption. |
| Gateway WebSocket lifecycle and RFB input | The app can detect its own viewer connections and human input. Raw RFB inspection requires proper parsing, not searching arbitrary WebSocket chunks for a byte value. |
| macOS Unified Logging / `screensharingd` | Useful diagnostics. No documented stable public event schema or supported notification API for "human now owns Screen Sharing" was established in the reviewed Apple sources. |
| TCP 5900 connection or process existence | Hints only. `screensharingd` running does not prove a connected human; a connected socket does not prove control. Jump may use a different path entirely. |
| Jump session CLI | Documented active-session listing exists, but the page requires Connect 10.16+ Alpha and administrator access. Installed host version is unknown. Useful supplemental detection if available. |

[noVNC event API](https://github.com/novnc/noVNC/blob/v1.7.0/docs/API.md), [Apple logging documentation](https://developer.apple.com/documentation/os/logging), [Jump session CLI requirements](https://docs.jumpdesktop.com/deployment/manage-sessions-cli/), accessed 2026-10-24.

For on-machine discovery, this is a diagnostic starting point, not a verified event contract:

```sh
/usr/bin/log stream --style json --info --predicate 'process == "screensharingd"'
```

Record known connect, authenticate, control, disconnect, failed-login, and reconnect cases on 26.4 and the patched target version. Privacy redaction, log levels, process changes, and multiple clients can defeat message matching. Do not ship an invented Darwin notification name or assume a capture/privacy menu-bar icon means a remote human is controlling the Mac.

### Recommended handoff protocol

This is an application design recommendation, not vendor behavior:

1. Keep a lease per desktop, with owner `human`, `agent:<id>`, or `none`, plus a monotonically increasing generation. Grant viewing without input rights.
2. On **Take control**, revoke the agent generation immediately. Stop admitting its actions, discard queued actions, cancel the pending tool batch, and wait for any admitted action to settle. Then enable human input. A model can keep thinking while its tools are denied.
3. Enforce that generation immediately before every desktop, browser, clipboard, and keyboard mutation. A stale agent worker must not regain control because it missed a UI notification.
4. During human ownership, deny all agent mutations for that desktop. Two cursors do not make simultaneous edits to the same document safe.
5. On **Return to agent**, obtain a fresh screenshot/state, invalidate old coordinates and element references, and grant a new generation. Release all held keys/buttons during handoff.
6. Heartbeat the human session. On connection loss, stop accepting its input and enter a paused/reconnect state. Do not silently restart the agent because a phone backgrounded the PWA.

External Jump or native Screen Sharing bypasses this app's lease unless separately integrated. Provide a Mac-local pause control, pause before opening Jump from the app, and use validated external-session detection conservatively. The app cannot guarantee exclusive ownership while arbitrary outside clients retain uncontrolled write access. No claim that Unified Logging alone fixes that gap.

## 4. Two simultaneous agent desktops on 16 GB

Apple's Tahoe SLA section 2B(iii) allows up to two additional virtual macOS copies on an eligible Apple-branded host already running macOS, for specified development, testing, server, or personal noncommercial uses. The grant has acquisition and use conditions; it is not an unrestricted hosting license. This confirms the earlier two-VM statement with those qualifications. [Apple Tahoe 26 SLA, section 2B, accessed 2026-10-24](https://www.apple.com/legal/sla/docs/macOSTahoe.pdf).

### Memory and isolation choices

These are **vendor defaults/requirements and arithmetic**, not measured resident memory. "Remaining" is nominal physical memory before the host OS, hypervisor, graphics, agents, app server, caches, and other processes. Units below follow each vendor's wording.

| Option | Vendor-stated memory evidence | Capacity consequence on the supplied 16 GB host |
| --- | --- | --- |
| Host + one Lume macOS guest | Lume defaults to 8 GB per guest. Its requirements page says 8 GB free and parenthetically 16 GB for an 8 GB guest. | One 8 GB allocation leaves nominally 8 GB. The docs' free-memory guidance must be respected; 16 GB installed is not proof that 8 GB is free or that the workload fits. |
| Host + one Tart macOS guest | Tart defaults to 4 GB and 2 CPUs. | A 4 GB allocation leaves nominally 12 GB. This is a sensible first native-Mac trial; increase allocation only after checking actual memory pressure. |
| Two Tart macOS guests | Same 4 GB default, configurable with `tart set`. | Two defaults allocate 8 GB total, leaving nominally 8 GB. Independent guest desktops are real; comfortable Chrome capacity remains unproven. |
| Two default Lume macOS guests | 8 GB each. | Allocates 16 GB before host overhead. Do not recommend this configuration on this machine. Lower allocations are configurable but are not a published Chrome workload guarantee. |
| UTM macOS guest | UTM documents configurable memory, not a Chrome-specific minimum in the reviewed pages. | No verified UTM number establishes a more memory-efficient equivalent desktop. Its GUI is an alternative VM manager, not evidence of lower guest RAM needs. |
| Cua Driver on host | No vendor-stated fixed RAM budget found. No additional guest OS allocation. | Can support separate app/window targets, but these share one login, files, clipboard, and desktop. Not two isolated desktops. |
| ARM64 Debian Linux desktop | Debian ARM64 installation guide lists 1 GB minimum, 2 GB recommended with desktop, with swap assumptions. Tart's default VM allocation is 4 GB. | A 4 GB Tart Linux trial uses the vendor VM default and leaves nominally 12 GB. Debian's 2 GB is an OS baseline, not a Chrome minimum. Two such 4 GB guests allocate 8 GB total if two isolated browser desktops are needed. |

Sources, accessed 2026-10-24: [Lume requirements](https://cua.ai/docs/lume), [Lume memory flags](https://cua.ai/docs/lume/reference/cli), [Tart defaults](https://tart.run/quick-start/), [UTM system settings](https://docs.getutm.app/settings-apple/system/), [Debian ARM64 requirements](https://www.debian.org/releases/stable/arm64/ch03s04.en.html).

**Minimum RAM per macOS guest that still runs the intended Chrome workload: unknown.** A bootable VM, an accepted memory setting, and successful Chrome launch are different thresholds. Neither Tart's 4 GB default nor Lume's 8 GB default establishes a minimum for two concurrently active agent workloads. Smaller examples should not be sold as proven capacity. No local test was possible from this Windows research session.

Lume additionally lists 50 GB free disk per macOS guest plus the restore image; its CLI defaults to a 100 GB virtual macOS disk. Tart's quick start downloads a roughly 25 GB image. Virtual disk size, download size, and physical SSD use are different quantities. [Lume requirements](https://cua.ai/docs/lume), [CLI defaults](https://cua.ai/docs/lume/reference/cli), [Tart quick start](https://tart.run/quick-start/).

### Cua Driver background control

Cua Driver's documented model is per-call targeting of a window by PID/window ID or the primary desktop. Window actions default to background delivery, using accessibility actions, targeted pixel input, or browser CDP. Background delivery avoids raising the window or moving the real pointer; the agent cursor is an overlay. Desktop-target actions require foreground delivery. Separate sessions should use distinct target windows and browser profiles. This is useful parallel app work, not separate macOS login sessions. [How Cua Driver works, accessed 2026-10-24](https://cua.ai/docs/cua-driver/concepts/how-cua-driver-works).

Published macOS coverage includes AppKit, SwiftUI, Electron, Tauri, and WKWebView. This is toolkit coverage, not certification of every application. The landing page demonstrates QGIS, Preview, GIMP, and Inkscape; demonstrations are not exhaustive guarantees. Limits include off-Space SwiftUI trees, keyboard commits to minimized windows, apps accepting only HID-tap input, and some background scroll/drag operations. Unsupported actions can refuse rather than silently take over. [Platform support](https://cua.ai/docs/cua-driver/concepts/platform-support), [demonstrated apps](https://cua.ai/docs/cua-driver), accessed 2026-10-24.

The optional `CUA_DRIVER_ALLOW_BRIEF_FOREGROUND=1` lets certain native drag-and-drop steps briefly move the real pointer and restore it afterward. Leave this disabled while Kausthubh is working. Explicit `delivery_mode: "background"` never escalates that way. Cursor colors distinguish sessions visually; they are not an authorization boundary. [Driver operations guide, accessed 2026-10-24](https://cua.ai/docs/cua-driver/guides/operate).

### Linux and Chrome

Use ARM64 virtualization on the M4, not x86 emulation as the default. Current Google installation instructions explicitly list Linux ARM64 CPUs and arm64 DEB/RPM packages. Google announced the ARM64 Linux rollout on 2026-03-12 for Q2 2026, so the older blanket claim "Google Chrome is unavailable on Linux ARM" is stale. The exact package/version in the chosen guest still needs installation verification. [Google Chrome requirements, accessed 2026-10-24](https://support.google.com/chrome/answer/95346?hl=en), [Google announcement, 2026-03-12](https://blog.google/chromium/bringing-chrome-to-arm64-linux-devices/).

Use Debian ARM64 with a light X11 desktop if memory is the priority. Debian recommends lighter alternatives such as Xfce over GNOME/KDE for constrained systems. Do not call all Linux desktops lightweight: Ubuntu 26.04's current desktop page specifies 6 GB system memory. [Debian guide](https://www.debian.org/releases/stable/arm64/ch03s04.en.html), [Ubuntu desktop requirements](https://ubuntu.com/download/desktop), accessed 2026-10-24.

### OpenAI built-in Computer Use / `cua_repl`

OpenAI documents targeting an approved **specific app or window**, and background work on macOS. App access is permission-controlled. [OpenAI Computer Use documentation, accessed 2026-10-24](https://learn.chatgpt.com/docs/computer-use).

I found no documented `cua_repl` parameter for an arbitrary VM display or VNC endpoint. This session's exposed schema selects browsers/tabs and disables native APIs; it does not establish the Mac installation's capabilities. Driving a host VM-viewer window may expose only pixels. Input compatibility is unverified.

For guest-native targeting, run a supported runtime **inside each guest** and route agents explicitly. Cua documents a guest-local driver with MCP over SSH. This does not extend OpenAI's plugin automatically. OpenAI documents a Windows VM example; Mac-guest app/plugin compatibility, accounts, and permissions remain unverified. [Cua VM/remote guide](https://cua.ai/docs/cua-driver/guides/vms-and-remote), [OpenAI documentation](https://learn.chatgpt.com/docs/computer-use).

## 5. Streaming and takeover by option

| Execution option | Picture/input path into the app | Takeover and isolation |
| --- | --- | --- |
| Host desktop | noVNC -> app WebSocket gateway -> host Screen Sharing on loopback 5900. | Revoke the host agent lease before enabling human RFB input. Shares the real host login and desktop. |
| Lume macOS VM | Lume provides a VNC endpoint even with its native viewer hidden. Read the actual VNC URL from `lume get`; bridge that endpoint into noVNC. Alternatively enable guest Screen Sharing and connect to the guest IP. | Separate lease for that guest; host remains independent. Driver/helper inside guest, not the host helper. Hypervisor VNC and guest Screen Sharing are different endpoints with potentially different clipboard/authentication behavior. |
| Tart macOS VM | Maintainer source defines `--vnc` for Screen Sharing and `--vnc-experimental` for the Virtualization.framework server. For the stable integration path, enable guest Screen Sharing and bridge guest IP:5900. | One broker route and lease per VM. Both agents can run independently until their own desktop is taken over. |
| UTM macOS VM | Most portable path is guest Screen Sharing -> noVNC gateway. Do not assume its QEMU SPICE display is a browser VNC endpoint, especially for Apple Virtualization macOS guests. | Guest-local control lease. VM viewer clipboard integration is separate from VNC clipboard. |
| Host Cua background windows | Keep noVNC for the whole host desktop; Cua window screenshots can provide task previews. Cua Spaces streaming can separately stream a window/display when integrated. | Window-scoped leases can allow two independent tasks, but whole-desktop takeover should revoke both host agents. Shared clipboard/global dialogs still need coordination. |
| Linux guest with Chrome | Guest X11 VNC server -> noVNC, or KasmVNC inside guest. Agent uses CDP or guest computer-use runtime. | Revoke guest/browser lease and interact with the same browser profile through its streamed desktop. Guest remains separate from the host. |
| Browser-only CDP task | CDP screenshots/screencast frames plus Input commands can power a custom browser viewport. This does not include native dialogs or the full OS screen. | Broker must gate DOM/CDP writes as well as mouse/keys. For whole-browser chrome and OS dialogs, switch to the guest desktop viewer under the same lease. |

[Lume run/get endpoint documentation](https://cua.ai/docs/lume/reference/cli), [Tart run implementation and experimental warning](https://github.com/cirruslabs/tart/blob/main/Sources/tart/Commands/Run.swift), [UTM macOS guest support](https://docs.getutm.app/guest-support/macos/), [CDP Page screencasting](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-startScreencast), [CDP Input domain](https://chromedevtools.github.io/devtools-protocol/tot/Input/), accessed 2026-10-24. Verify flags against the installed Tart release, since `main` is a moving source reference.

For CDP, use a dedicated persistent agent browser profile and a private backend connection. Chrome 136 changed remote-debugging command-line flags so they require a nondefault `--user-data-dir`; do not assume they attach to `dabot`'s normal signed-in Chrome profile. [Chrome remote debugging change, published 2025-03-17](https://developer.chrome.com/blog/remote-debugging-port).

### Cua streaming is a separate integration choice

Cua Spaces documents RCDP streaming of displays or windows, using short-lived media tickets. Browser transport is WebSocket; native direct transport can use QUIC. Mac H.264 encoding uses VideoToolbox; browser decoding uses WebCodecs. Its ready decoded streaming client is part of Spaces under FSL-1.1-MIT, distinct from the MIT Driver. The wire contract is open source and browser examples exist, but integrating it still requires a player, ticket handling, and input policy. Do not assume installing Driver supplies an embeddable video widget. Policies include `view_only`, `background_only`, and `allow_activation`. [Cua streaming guide, accessed 2026-10-24](https://cua.ai/docs/spaces/guides/stream-a-desktop).

Cua's PresenceService reports participants and cursor updates. It can inform the app's presence UI, but presence is not the exclusive lease proposed here. Revoke the agent's mutation capability and close/reissue writable media access when handing over; keep all control paths under the same broker. [Cua streaming/presence protocol reference, accessed 2026-10-24](https://cua.ai/docs/cua-sdk/reference/protocol/env-stream).

## Recommended implementation order and unresolved gates

1. Patch the host OS, then verify noVNC 1.7 account authentication against the actual host before changing its authentication settings. Add the whole-screen Desktop tab with explicit view/take-control states and an enforcing server lease.
2. Validate Pixel Chrome and the intended APK WebView separately: right-click, drag, scroll, keyboard/IME, Command shortcuts, clipboard both ways, landscape rotation, reconnect, screen lock, and backgrounding. These are untested acceptance cases.
3. For two native-Mac tasks, start with host + one Tart guest at its documented 4 GB default, with a guest-local driver. This offers two desktops without committing to two guest OS allocations. Lume is attractive for its API and ready VNC endpoint, but its default/guidance consumes more of this host's memory budget.
4. For browser-only tasks, use an ARM64 Linux guest at Tart's documented 4 GB default, a light desktop, Chrome, and a dedicated CDP profile. Two 4 GB Linux guests are an alternative if both agents need isolation and the host should stay free of agent interaction. These allocations remain trial configurations, not measured recommendations.
5. Treat host-only Cua background control as a useful optional fast path after testing the exact apps. It cannot satisfy a hard requirement for two fully isolated Mac desktops. If two active macOS guests with real workloads fail the memory-pressure gate, use more RAM or another machine rather than promising that a smaller guest allocation fixes it.

Open issues are concrete: actual Mac authentication/encoding negotiation; Pixel/WebView behavior; stable external-session detection; OpenAI plugin Mac-VM compatibility; Chrome workload memory; and Cua streaming licensing/integration fit. Research is complete enough to choose a prototype, but none of these runtime gates passed during this read-only Windows research session.
