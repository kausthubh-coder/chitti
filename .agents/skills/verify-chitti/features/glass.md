# Glass UI (Beta)

## Sub-features

- A switch in Settings: web Settings page under "Look", Android Settings under Theme. Off by default, stored per device: web `localStorage["chitti-glass-ui"] = "on"` (sets `data-glass="bubble"` on `<html>`), Android SecureStore `chitti-glass-ui`.
- Off: the PR #89 glass, unchanged. On: bubble glass on every surface that glass covers: chat header fabs and name pill, composer (+, field, mic), plus menu, You menu, search palette, sheets (new bot, sign-in, add login), call card and toast, segmented controls, switches, form fields, buttons.
- Web: each `.liquid` element gets a rim image baked for its size (`bubbleRim` in `apps/web/src/ui/liquid.logic.ts`, light and dark variants as `--bubble-rim-light/dark`). Chromium keeps the per-size lens in `backdrop-filter`; WebKit and Firefox get frost plus the same rim.
- Android: `useTheme().bubble`; `LiquidFill`, `GlassSheen`, `useGlassPress`, `GlassSwitch` and `GlassSegments` in `apps/android/src/ui/` draw the bubble look with Skia and expo-blur.

## Prove it

- Web: with the lab seed, set the localStorage key in an init script (or flip the switch in Settings) and capture `/b/school`, `/settings`, `/connections`, the plus menu, the You menu, Ctrl K and the New bot sheet at 390 and 1440, light and dark, in Chromium, WebKit and Firefox, on and off. Off must match main pixel for pixel.
- Look closely at a segmented control in dark mode: the thumb sits above the label, so it must stay clear enough to read the label.
- Android: Settings, flip Glass UI (Beta), open a chat; capture light and dark. Hold the switch: the knob swells into a clear lens (a long press also toggles it).
- The call card needs real Codex; with fake harnesses it only shows "Calls need the real Codex harness".
