import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./checkout.mjs";

const css = readFileSync(join(root, "apps/web/src/ui/theme.css"), "utf8");
const block = (selector) => css.slice(css.indexOf(selector)).split("}")[0];
const BOT_COLORS = ["blue", "teal", "orange", "purple", "green", "pink", "olive"];
const NAMES = [
  "bg",
  "side",
  "bubble",
  "bubble-2",
  "me",
  "on-me",
  "field",
  "sunken",
  "card",
  "ink",
  "ink2",
  "ink3",
  "on-ink",
  "unread",
  "need",
  "ok",
  "hover",
  "select",
  "line",
  "line2",
  "scrim",
  ...BOT_COLORS,
  "felt",
  "answer",
  "decline",
  "good",
  "bad",
];

function oklchToHex(l, c, h, alpha) {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const [L, M, S] = [l_ ** 3, m_ ** 3, s_ ** 3];
  const lin = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  const gamma = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  const hex = lin
    .map((x) =>
      Math.round(Math.min(1, Math.max(0, gamma(x))) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
  return alpha === 1
    ? `#${hex}`
    : `#${hex}${Math.round(alpha * 255)
        .toString(16)
        .padStart(2, "0")}`;
}

function theme(selector) {
  const text = block(selector);
  const out = {};
  for (const name of NAMES) {
    const m = new RegExp(`--${name}:\\s*oklch\\(([\\d.]+)%\\s+([\\d.]+)\\s+([\\d.]+)(?:\\s*/\\s*([\\d.]+))?\\)`).exec(
      text,
    );
    if (!m) throw new Error(`no --${name} in ${selector}`);
    out[name.replace(/-(\w)/g, (_, x) => x.toUpperCase())] = oklchToHex(
      Number(m[1]) / 100,
      Number(m[2]),
      Number(m[3]),
      m[4] ? Number(m[4]) : 1,
    );
  }
  return out;
}

const tokens = { light: theme('[data-theme="light"]'), dark: theme('[data-theme="dark"]') };
const body = `export const TOKENS = ${JSON.stringify(tokens, null, 2)} as const;\n\nexport type Tokens = Record<keyof (typeof TOKENS)["light"], string>;\n`;
const nativeBody = [
  "package dev.kausthubh.chitti.notifications",
  "",
  "internal val botFaceColors = mapOf(",
  ...BOT_COLORS.map((color) => `  "${color}" to "${tokens.light[color]}",`),
  ")",
  "",
].join("\n");
const generated = [
  ["packages/core/src/tokens.gen.ts", body],
  [
    "apps/android/modules/chitti-notifications/android/src/main/java/dev/kausthubh/chitti/notifications/BotFaceColors.kt",
    nativeBody,
  ],
];
for (const [path, contents] of generated) {
  const out = join(root, path);
  if (process.argv.includes("--check")) {
    if (readFileSync(out, "utf8") !== contents) {
      console.error(`${path} is out of date. Run bun run tokens.`);
      process.exit(1);
    }
  } else writeFileSync(out, contents);
}
console.log(`tokens: ${Object.keys(tokens.light).length} colors, light and dark`);
