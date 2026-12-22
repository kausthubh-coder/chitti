# Bubble glass (Beta), Android only

## Sub-features

- Solid is the default. "Bubble glass (Beta)" is a switch in the Android app's Settings under Appearance, kept in SecureStore `chitti-glass`. The value `bubble` turns it on. The web app has no glass.
- It is a Skia soap film: `apps/android/src/ui/soap/` (`soap.sksl.ts`, `tables.gen.ts`), `ui/BubbleControls.tsx` (the switch), `ui/GlassSegments.tsx`, `features/chats/ListBar.tsx`, and `ui/Glass.tsx` (`LiquidFill`, `GlassSheen`, `GlassFace`, `useGlassPress`). All of them read `useBubbles()` from `lib/theme.ts`. In Bubble the chat's messages scroll under the header and composer, which blur them with `modules/chitti-glass` (`GlassBackdrop`).
- The saved values `critly` and `plain` from before the redo also mean Bubble (`savedBubbles` in `packages/core/src/glass.logic.ts`), so a device that had glass on keeps it.
- Message bodies use `useMessageBody` in `ui/kit.tsx`. Inside a card the two surface colours swap (`CardSurface`).
- The tapback's emoji bar is live glass over the chat (`GlassFace live`); its Reply menu and sheets stay solid so text never shows through.
- At rest in light mode a bubble is a pale body, a thin rim and a soft shadow, with no rainbow, judged against iMessage. The colour comes from touch and fades as the wobble settles. Cards and big panels never get a rainbow, and text under a panel must not show through.

## Prove it

- Android, on `chitti-pixel-9-pro`: Settings, turn the switch on, then look at the list, a chat, the tapback, the New bot sheet, a profile and Search in light and dark. Then turn it off and look again. `node scripts/e2e/bubble-android.mjs` measures cold start and frames.
- A long-press or tap on a card button answers the card. Restart the server on fresh data before checking cards again.
- The call card needs real Codex. With fake harnesses it only shows "Calls need the real Codex harness".
