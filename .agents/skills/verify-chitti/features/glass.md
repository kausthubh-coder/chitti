# Bubble glass (Beta)

## Sub-features

- Solid is the default. "Bubble glass (Beta)" is a switch in Settings under Appearance, stored per device: localStorage `chitti-glass` on web, SecureStore `chitti-glass` on Android. The value `bubble` turns it on.
- Web runs on the bubli kit, vendored at `apps/web/vendor/bubli-*.tgz`. `apps/web/src/ui/bubbles.tsx` holds Chitti's fit: `ChittiBubbles` (provider and per-family `TUNE`), `Film` and `Bubble` (a film on any button), `Pane` (a frosted panel), `Grow` (a menu that grows out of its button), `toneMaterial`. `ui/bubbles.css` maps `--bubli-*` to Chitti's tokens. `lib/glass.ts` holds the setting and sets `data-surfaces` on `<html>`.
- bubli gives each visible bubble a film clock that draws about 32 times a second. Chitti pauses it once, through `material` on `BubliTheme` in `ChittiBubbles`, and with `filmMoves: false` on every family, so a resting page draws nothing.
- Android can't run bubli. It keeps the Skia soap film: `apps/android/src/ui/soap/` (`soap.sksl.ts`, `tables.gen.ts`), `ui/BubbleControls.tsx` (the switch), `ui/GlassSegments.tsx`, `ui/Dock.tsx`, and `ui/Glass.tsx` (`LiquidFill`, `GlassSheen`, `GlassFace`, `useGlassPress`). All of them read `useBubbles()` from `lib/theme.ts`. In Bubble the chat's messages scroll under the header and composer, which blur them with `modules/chitti-glass` (`GlassBackdrop`).
- Phone shell on both clients: tabs for Today, Bots, Connections, Memory and Settings in a floating dock of icons, with a round search button beside it. Passwords, Usage, and Phone on Android stay under Settings. Web: `features/phone/Dock.tsx`. Android: `app/(tabs)/_layout.tsx`.
- A chat has no coloured glow in either mode: the chat sits on the plain page colour, and the header and composer fades in `ui/bubbles.css` paint that same `--bg`.
- The saved values `critly` and `plain` from before the redo also mean Bubble (`savedBubbles` in `packages/core/src/glass.logic.ts`), so a device that had glass on keeps it.
- On web in Bubble, every text message is a bubli film (`<Film tone="me" | "them">` in `features/chat/Message.tsx`, tones in `toneMaterial`): his messages are an ink bubble (dark in light mode, light with dark text in dark mode), the bot's are clear glass with a thin rim, and no tail. Cards keep the resting look in CSS: `--msg-*` in `ui/bubbles.css`. Android uses `useMessageBody` in `ui/kit.tsx`. Inside a card the two surface colours swap (`CardSurface` on Android). A film follows its host's CSS corner radius, so the composer stays a rounded box when a draft grows.
- The tapback's emoji bar is live glass over the chat (`GlassFace live`); its Reply menu and sheets stay solid so text never shows through.
- At rest in light mode a bubble is a pale body, a thin rim and a soft shadow, with no rainbow, judged against iMessage. The colour comes from touch and fades as the wobble settles. Cards and big panels never get a rainbow, and text under a panel must not show through.

## Prove it

- Web, with the lab seed and a production build:
  - `node scripts/e2e/bubble-lifecycle.mjs <url> <out>`: switching on and off leaves nothing new, 0 draws at rest, a lost context and no WebGL cause no page errors.
  - `node scripts/e2e/bubble-a11y.mjs <url>`: keyboard, focus rings, roles, hit areas, tab sizes, reduced motion, contrast in both modes and themes. It measures contrast on `/b/cto`, so don't answer that bot's card first.
  - `node scripts/e2e/chat-fades.mjs <url> [bot]`: in Bubble, the header and composer fades paint the same colour as the chat behind them, and the list scrolls under the composer, at 2000 and 390 wide in Firefox and Chrome. A fade that paints a different colour shows as a band.
  - `node scripts/e2e/bubble-shots.mjs <url> <out> [filter]`: every control at 390 and 1440, light and dark.
  - `node scripts/e2e/bubble-perf.mjs --base=<url> --baseDist=<main's dist>`: median of 5 for draws, main thread, GPU and frames against main.
- Android, on `chitti-pixel-9-pro`: Settings, turn the switch on, then look at each tab, a chat, the tapback, the New bot sheet and Search in light and dark. Then turn it off and look again. `node scripts/e2e/bubble-android.mjs` measures cold start and frames.
- A long-press or tap on a card button answers the card. Restart the server on fresh data before checking cards again.
- The call card needs real Codex. With fake harnesses it only shows "Calls need the real Codex harness".
