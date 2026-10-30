# Glass UI (Beta)

## Sub-features

- A choice of Off, Critly or Plain in Settings: web Settings page and Android Settings, both under Appearance. Off by default, stored per device: web `localStorage["chitti-glass"]` holds `critly` or `plain` (sets `data-glass` on `<html>`), Android SecureStore `chitti-glass`.
- Off: the PR #89 glass, unchanged. Critly and Plain: two takes on bubble glass on every surface that glass covers: chat header fabs and name pill, composer (+, field, mic), plus menu, You menu, search palette, sheets (new bot, sign-in, add login), call card and toast, segmented controls, switches, form fields, buttons.
- Critly on web: `apps/web/src/ui/bubble.css`, rims and its own lens map from `ui/bubble.logic.ts` (`--bubble-rim`), a softer press, solid surfaces under reduced transparency and more contrast.
- Plain on web: the `[data-glass="plain"]` rules in `apps/web/src/ui/glass.css`, rims from `plainRim` in `ui/liquid.logic.ts` (`--bubble-rim-light/dark`, `--bubble-knob-light/dark`), the #89 lens.
- Both on web: Chromium refracts in `backdrop-filter`; WebKit and Firefox get frost plus the same rim.
- Android: `useGlass()` from `lib/theme.ts`; `LiquidFill`, `GlassSheen`, `useGlassPress`, `GlassSwitch` and `GlassSegments` in `apps/android/src/ui/` branch on it (`CritlyFilm`, `CritlyRim`, `PlainRim`) and draw with Skia and expo-blur.

## Prove it

- Web: with the lab seed, set the localStorage key in an init script (or pick in Settings) and capture `/b/school`, `/settings`, `/connections`, the plus menu, the You menu, Ctrl K and the New bot sheet at 390 and 1440, light and dark, in Chromium, WebKit and Firefox, for all three. Off must match main pixel for pixel, apart from the new row in Settings.
- Switching must apply live, without a reload, and leave no rim behind from the last choice.
- Look closely at a segmented control in both themes: the thumb sits above the label, so it must stay clear enough to read the label.
- Android: Settings, pick each choice, open a chat; capture light and dark. Hold a switch: the knob swells into a clear lens (a long press also toggles it).
- The call card needs real Codex; with fake harnesses it only shows "Calls need the real Codex harness".
