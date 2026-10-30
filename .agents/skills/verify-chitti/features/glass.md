# Glass UI (Beta)

## Sub-features

- A choice of Off, Critly or Plain in Settings: web Settings page and Android Settings, both under Appearance. Off by default, stored per device: web `localStorage["chitti-glass"]` holds `critly` or `plain` (sets `data-glass` on `<html>`), Android SecureStore `chitti-glass`.
- Off: the PR #89 glass, unchanged. Critly and Plain: two takes on bubble glass on every surface that glass covers: chat header fabs and name pill, composer (+, field, mic), plus menu, You menu, search palette, sheets (new bot, sign-in, add login), call card and toast, segmented controls, switches, form fields, buttons.
- Critly on web: `apps/web/src/ui/bubble.css`, rims and its own lens map from `ui/bubble.logic.ts` (`--bubble-rim`), a softer press, solid surfaces under reduced transparency and more contrast.
- Plain on web: the `[data-glass="plain"]` rules in `apps/web/src/ui/glass.css`, rims from `plainRim` in `ui/liquid.logic.ts` (`--bubble-rim-light/dark`, `--bubble-knob-light/dark`), the #89 lens.
- Both on web: Chromium refracts in `backdrop-filter`; WebKit and Firefox get frost plus the same rim.
- Android: `useGlass()` from `lib/theme.ts`; `LiquidFill`, `GlassSheen`, `useGlassPress`, `GlassSwitch` and `GlassSegments` in `apps/android/src/ui/` branch on it and draw with Skia and expo-blur. Critly and Plain share the liquid-glass engine's look (`~/dev/liquid-glass` on the Mac): `RIM_FX` paints its rim per pixel (dark outline, thin-film rainbow strongest away from the light, milky inner glow, glints at 10:30 and 4:30, specular), `LENS_FX` bends what is under knobs and segment thumbs by Snell's law through the bezel, with a 1px colour split. The optics numbers live in `ui/bubble.logic.ts`. Critly has the denser milk. Ink-filled glass (primary buttons, send, active call buttons) takes the dark rim (`inverted`).
- Android chat with Critly or Plain: messages scroll under the header and composer; a 92% veil keeps text out of the way, and the glass buttons blur what is under them. Off keeps the solid bands.

## Prove it

- Web: with the lab seed, set the localStorage key in an init script (or pick in Settings) and capture `/b/school`, `/settings`, `/connections`, the plus menu, the You menu, Ctrl K and the New bot sheet at 390 and 1440, light and dark, in Chromium, WebKit and Firefox, for all three. Off must match main pixel for pixel, apart from the new row in Settings.
- Switching must apply live, without a reload, and leave no rim behind from the last choice.
- Look closely at a segmented control in both themes: the thumb sits above the label, so it must stay clear enough to read the label.
- Android: Settings, pick each choice, open a chat; capture light and dark. Hold a switch: the clear knob swells into a lens, the colour runs only to its centre, and the track bends at its rim (a long press also toggles it). Scroll a long chat so a message sits under the Call button: the button picks up its colour.
- Off on Android must match main pixel for pixel: capture Settings, a chat and the Phone page with Off on this branch and on main, and diff them (`ffmpeg ... blend=all_mode=difference,signalstats`); the largest difference should be 0 or 1.
- The call card needs real Codex; with fake harnesses it only shows "Calls need the real Codex harness".
