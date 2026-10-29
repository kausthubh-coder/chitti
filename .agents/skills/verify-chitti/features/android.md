# Android app

## Sub-features

- Home: logo header, round Settings, Search and New bot buttons, bots sorted needs-you first with live blobs. There is no bottom tab bar.
- Chat: floating Back, name pill (details) and screen buttons; bubbles; typing bubble while it works with the status under its name; question, approval (fingerprint) and blocked cards with the bot's live browser or native Mac screen; the composer with send and stop.
- Chat messages: hold a bubble for the tapback overlay (emoji bar, more emoji, Reply), swipe a bubble right to reply (a reply arrow fades in, a tick of haptics at the threshold), reaction badges, quotes that scroll to the original, the composer's "Replying to" bar, a "New" divider, Jump to latest, routine notes.
- Take over and watch: a full-screen WebView of the web app's `/screen/<bot>` route (CDP browser stream with click, scroll, typing, Back, Zoom and Give back; `screen=desktop` keeps noVNC for native apps).
- Settings is the hub: Connections, Passwords, Memory and Usage limits rows (each opens a page with Back), then the Mac, Theme, updates and notifications. New bot and details sheets, Search, share-to-Chitti (`ACTION_SEND` text picks a bot and drafts it).
- Updates: when the Mac has a newer build (`/api/android/latest`), the app downloads it on its own (Home shows "Chitti <version> is ready" and "Downloading, N% of M MB"), checks its SHA-256 and keeps it in `files/updates/`. Then the banner says "Downloaded. Tap Update to install it." Update installs straight away when Chitti installed the running version itself and holds `UPDATE_PACKAGES_WITHOUT_USER_ACTION`; otherwise Android's prompt opens from Chitti's own screen. Closing the prompt shows "Update cancelled. It's still downloaded." and Update brings it back. After an update Chitti posts "Chitti updated to <version>. Tap to open" (Android 16 blocks reopening the app from the background). A failed download, failed install or cancel also offers "Get it from GitHub instead" (the release page). To test: build debug APKs with rising versionCodes (bump `app.json`, `expo prebuild`, `:app:assembleDebug`). Copy one into `<worktree>/.chitti-dev/releases/` with a `latest.json` (version, versionCode, file, bytes, sha256), point the app at the dev server and Metro, and relaunch it. Debug installs over a release build fail on the signature, so uninstall first on a `-read-only` emulator.
- Notifications: a bot's reply to his message posts on the "Replies" channel ("<bot> replied to you", Re: his words); a bot's reaction posts nothing. One ongoing live card (promoted on Android 16): bot names in the chat header's words ("school is browsing…", "3 bots are on it", "school needs you"), up to three stacked faces, the chip ("school", "3 on it", "2 need you") and, when a bot needs him, that card's buttons (code and question buttons open the chat there). An alert per new card, with the bot's face and a badge: Sign in (opens the sign-in sheet) and Not now; the code typed inside the alert ("Type the code", posts to `/api/sign-in/secret`); "Tap 47 on your phone" with Open Duo or Open Authenticator; Once, Always, No for logins and phone access; Take over with a snapshot of the stuck page; the question's options as chips; Send and Not now that answer from the shade; Pay (the card's own words) opening the fingerprint screen. An inline answer shows "Sent: <answer>" ("Sent: the code" for codes) for 2.5 s.

- Feel: pushes and pops use the 200 ms `ios_from_right` transition; every Back (button or swipe) ticks a haptic; round buttons, bot rows, card answers and settings rows tick; a bot message landing in the open chat ticks; calls buzz on connect, end and error. Calls play native tones from `ChittiTones.kt`: ringback while connecting, a beep when live, a drop tone at the end.

## How to get to it (user POV)

Open Chitti. Deep links: `chitti://b/<bot>`, `chitti://memory`, `chitti://settings`, `chitti://approve/<bot>/<item>`.

## Driving it with adb

`scripts/e2e/adb.sh` wraps adb for `emulator-5580`: `ui` prints the visible labels with their centers, `tapon "<label>"` taps one, `tap x y`, `text "..."`, `key KEYCODE_HOME`, `open /b/school`, `shot <name>` (saves `.verify/android/<name>.png`). Labels in `ui` are cut at 70 characters, so prefer `open` deep links for long ones. WebView content (take over) isn't in `ui`; tap by position: "Give back" is near `640 2725`.
- Notifications: `adb -s emulator-5580 shell cmd statusbar expand-notifications`, then `ui` shows the alert's buttons once it is expanded (`tapon Expand` first); question chips are buttons named after each option. Read what was posted with `adb shell dumpsys notification --noredact | rg -A30 "pkg=dev.kausthubh.chitti" | rg "android.title="`.
- Make a card from the Mac side with the fake harness: `curl -s -XPOST 127.0.0.1:$PORT/api/commands -H 'content-type: application/json' -d '{"commandId":"<uuid>","command":{"type":"chat.send","botId":"<idle bot>","text":"approve: Pay $5 for X?"}}'`. A bot with a running turn takes the message as a steer, not a new card.

## Gotchas

- The emulator has no fingerprint enrolled, so approval falls through to approve; on his phone it shows BiometricPrompt.
- Android freezes background apps within seconds. Alerts while the app is in the background only arrive while bots are active (the foreground service), until FCM's service-account key is in place.
- No alert posts for the bot whose chat is open; go Home first. Alerts come from cards that arrive while the app is connected, so start the app before making cards; a card older than a minute at reconnect posts none.
- When another server replaces the one on the app's port (the sign-in proof), relaunch the app; until then it keeps the old state. The sign-in proof's cards: start `CHITTI_PROOF_HOLD=1 bun run e2e:signin`, relaunch the app within seconds, go Home, and the password, code and stuck alerts post during the run.
- Android 16 keeps a notification that got an inline reply ("lifetime extended") and ignores a plain cancel; Chitti posts the "Sent" update with a timeout instead.
- Phone-access alerts need that plugin turned on in the app (Settings, Phone) and the bot not yet allowed: `phone: phone_alarms {"action":"set","at":"2026-10-30T07:30","label":"Test"}`.
- After a reinstall, the app's notifications are cleared; the server address in Settings survives `install -r`.
- Build debug APKs with `CHITTI_SERVER=http://localhost:$PORT` (prebuild and gradle). The address is baked in at build time, not read from Metro. Without it a fresh install has no server and opens Settings; only `bun run android:release` defaults to production. On 2026-10-25 a debug build that still defaulted to production registered two emulator devices in production's event log on first launch.
- The shared AVD `chitti-pixel-9-pro` runs without `-read-only`, so a second copy can't start; if another thread holds `emulator-5580`, make your own AVD from the same image and delete it when done.
