const TAGS = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "polygon",
  "polyline",
  "line",
  "defs",
  "clipPath",
  "mask",
  "linearGradient",
  "radialGradient",
  "stop",
]);
const HIDDEN =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(title|desc|metadata|filter|script)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/gi;
const TAG = /<(\/?)([\w:-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const NUMBER = "[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?";
const NUMBERS = new RegExp(`^(?:[\\s,]*${NUMBER})+[\\s,]*$`, "i");
const LENGTH = new RegExp(`^\\s*(${NUMBER})(px|%)?\\s*$`, "i");
const TRANSFORM = new RegExp(
  `^(?:\\s*(?:matrix|translate|scale|rotate|skewX|skewY)\\((?:[\\s,]*${NUMBER})+\\s*\\)[\\s,]*)+$`,
  "i",
);
const PERCENT_RGB = /^rgb\(\s*([\d.]+)%\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*\)$/;
const COLOR =
  /^(?:#(?:[\da-f]{3}|[\da-f]{6})|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|[a-z]{3,20}|url\(#[\w-]+\))$/i;
const PATH_COUNTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const ID = /^[\w-]+$/;

const tidy = (value: number) => (Math.abs(value) < 1e6 ? String(Number(value.toFixed(4))) : null);

function color(value: string) {
  const plain = value.trim().replace(/^url\((['"])(.*)\1\)$/, "url($2)");
  const percent = PERCENT_RGB.exec(plain);
  if (percent) return `rgb(${percent.slice(1).map((part) => Math.round((Number(part) / 100) * 255))})`;
  return COLOR.test(plain) ? plain : null;
}

function length(value: string) {
  const [, number, unit = ""] = LENGTH.exec(value) ?? [];
  const plain = number === undefined ? null : tidy(Number(number));
  return plain === null ? null : `${plain}${unit === "%" ? "%" : ""}`;
}

export function plainPath(path: string): string | null {
  const parts: string[] = [];
  const next = (pattern: string, at: number) => {
    const found = new RegExp(`[\\s,]*(${pattern})`, "iy");
    found.lastIndex = at;
    const match = found.exec(path);
    return match ? { text: match[1]!, end: found.lastIndex } : null;
  };
  let at = 0;
  while (path.slice(at).trim()) {
    const command = next("[MLHVCSQTAZ]", at);
    if (!command || (!parts.length && command.text.toUpperCase() !== "M")) return null;
    at = command.end;
    const count = PATH_COUNTS[command.text.toUpperCase()]!;
    if (!count) {
      parts.push(command.text);
      continue;
    }
    let letter = command.text;
    let rounds = 0;
    for (;;) {
      const values: string[] = [];
      for (let i = 0; i < count; i++) {
        const flag = count === 7 && (i === 3 || i === 4);
        const value = next(flag ? "[01]" : NUMBER, at);
        if (!value) break;
        const plain = tidy(Number(value.text));
        if (plain === null) return null;
        values.push(plain);
        at = value.end;
      }
      if (!values.length && rounds) break;
      if (values.length < count) return null;
      parts.push(`${letter}${values.join(" ")}`);
      rounds++;
      letter = letter === "M" ? "L" : letter === "m" ? "l" : letter;
    }
  }
  return parts.length ? parts.join("") : null;
}

const list = (value: string) => (NUMBERS.test(value) ? value.trim() : null);
const oneOf =
  (...allowed: string[]) =>
  (value: string) =>
    allowed.includes(value.trim()) ? value.trim() : null;
const each = (names: string, check: (value: string) => string | null) =>
  names.split(" ").map((name) => [name, check] as const);

const CHECKS = new Map<string, (value: string) => string | null>([
  ...each("fill stroke stop-color color", color),
  ...each("x y width height cx cy r rx ry x1 y1 x2 y2 fx fy offset stroke-width stroke-miterlimit", length),
  ...each("opacity fill-opacity stroke-opacity stop-opacity", length),
  ...each("viewBox points", list),
  ...each("transform gradientTransform", (value) => (TRANSFORM.test(value) ? value.trim() : null)),
  ...each("fill-rule clip-rule", oneOf("evenodd", "nonzero")),
  ...each("stroke-linecap", oneOf("butt", "round", "square")),
  ...each("stroke-linejoin", oneOf("miter", "round", "bevel")),
  ...each("gradientUnits clipPathUnits maskUnits", oneOf("userSpaceOnUse", "objectBoundingBox")),
  ...each("clip-path mask", (value) => (/^url\(#[\w-]+\)$/.test(value.trim()) ? value.trim() : null)),
  ...each("id", (value) => (ID.test(value) ? value : null)),
  ["d", plainPath],
]);

const plainText = (value: string) =>
  value.replace(/&#(?:x([\da-f]+)|(\d+));/gi, (_, hex?: string, tens?: string) =>
    String.fromCodePoint(Math.min(hex ? Number.parseInt(hex, 16) : Number(tens), 0xffff)),
  );

function attributes(text: string, whole: boolean): string | null {
  const found = [...text.matchAll(ATTRIBUTE)].flatMap(([, name, double, single]) => {
    const value = plainText(double ?? single ?? "");
    if (name !== "style") return [[name!, value] as const];
    return value
      .split(";")
      .filter((rule) => rule.includes(":"))
      .map((rule) => {
        const at = rule.indexOf(":");
        return [
          rule.slice(0, at).trim(),
          rule
            .slice(at + 1)
            .replace("!important", "")
            .trim(),
        ] as const;
      });
  });
  const kept = new Map<string, string>();
  for (const [name, value] of found) {
    const check = CHECKS.get(name);
    if (!check || (whole && (name === "width" || name === "height"))) continue;
    const plain = check(value);
    if (plain === null) return null;
    kept.set(name, plain);
  }
  return [...kept].map(([name, value]) => ` ${name}="${value}"`).join("");
}

export function drawableLogo(svg: string): string | null {
  if (svg.length > 200_000) return null;
  const open: string[] = [];
  let drawn = "";
  let at = 0;
  const shown = svg.replace(HIDDEN, "").trim();
  for (const match of shown.matchAll(TAG)) {
    const [whole, closing, tag, text, alone] = match;
    if (shown.slice(at, match.index).trim() || !TAGS.has(tag!)) return null;
    at = match.index + whole.length;
    if (closing) {
      if (open.pop() !== tag) return null;
      drawn += `</${tag}>`;
      continue;
    }
    if (!open.length && (drawn || tag !== "svg")) return null;
    const kept = attributes(text!, !open.length);
    if (kept === null) return null;
    drawn += `<${tag}${kept}${alone ? "/" : ""}>`;
    if (!alone) open.push(tag!);
  }
  return drawn && !open.length && !shown.slice(at).trim() ? drawn : null;
}
