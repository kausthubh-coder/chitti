import { z } from "zod";
import type { FaceValues } from "./facePoses.ts";

export const Accessory = z.enum([
  "monocle",
  "glasses",
  "sunglasses",
  "headphones",
  "cap",
  "beanie",
  "top-hat",
  "grad-cap",
  "bow-tie",
  "scarf",
]);
export type Accessory = z.infer<typeof Accessory>;

type Paint = "ink" | "white" | "felt" | "orange" | "pink" | "blue" | "teal";
export type AccessoryMark = { d: string; fill?: Paint; stroke?: Paint; width?: number; opacity?: number };
type Follows = "eyes" | "brow" | "head" | "body";

export const ACCESSORIES: Record<Accessory, { label: string; follows: Follows }> = {
  monocle: { label: "Monocle", follows: "eyes" },
  glasses: { label: "Round glasses", follows: "eyes" },
  sunglasses: { label: "Sunglasses", follows: "brow" },
  headphones: { label: "Headphones", follows: "body" },
  cap: { label: "Cap", follows: "head" },
  beanie: { label: "Beanie", follows: "head" },
  "top-hat": { label: "Top hat", follows: "head" },
  "grad-cap": { label: "Graduation cap", follows: "head" },
  "bow-tie": { label: "Bow tie", follows: "body" },
  scarf: { label: "Scarf", follows: "body" },
};

const HEAD_WIDTH = [7.7, 9.5, 6.3];
const HEAD_MIDDLE = [12, 12, 12.4];
const BAND = [
  "M1.9 11.5C1.9 3.6 6.4 .3 12 .3s10.1 3.3 10.1 11.2",
  "M1.9 11.5V8.8Q1.9 .7 9.5 .7H14.5Q22.1 .7 22.1 8.8V11.5",
  "M2.3 12.5C2.5 7.8 6.6 .3 12.5 .2 17.8 .1 21.5 7.2 21.8 12.5",
];
const WRAP = [
  "M3.2 17.3Q12 21.8 20.8 17.3L20 20Q17 23.3 12 23.3T4 20Z",
  "M1.9 17.3Q12 21 22.1 17.3V19.3Q21.3 23.2 16.5 23.2H7.5Q2.7 23.2 1.9 19.3Z",
  "M2 17Q12 21.3 22 17L21.3 19.6Q18.5 22.8 12 22.8T2.9 19.6Z",
];

const circle = (x: number, y: number, r: number) =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;
const other = (color: string, first: Paint, second: Paint) => (color === first ? second : first);

export function accessoryMarks(name: Accessory, blob: number, color: string, small: boolean): AccessoryMark[] {
  const gap = small ? 3.75 : 3.2;
  const lens = small ? 4.1 : 3.35;
  const rim = small ? 1.3 : 0.85;
  const half = HEAD_WIDTH[blob] ?? HEAD_WIDTH[0]!;
  const mid = HEAD_MIDDLE[blob] ?? 12;
  const left = mid - half;
  const right = mid + half;
  switch (name) {
    case "monocle":
      return [
        { d: circle(12 + gap, 11, lens), stroke: "ink", width: rim },
        { d: `M${12 + gap + lens} 11.6q1.3 3.2 -.4 7.4`, stroke: "ink", width: small ? 0.9 : 0.55 },
      ];
    case "glasses":
      return [{ d: circle(12 - gap, 11, lens) + circle(12 + gap, 11, lens), stroke: "ink", width: rim }];
    case "sunglasses": {
      const pane = (side: number) => {
        const inner = 12 + side * 0.9;
        const outer = 12 + side * (gap + lens - 0.1);
        const middle = 12 + side * (gap + 0.3);
        return `M${inner} 8.6H${outer}V10.6Q${outer} 14 ${middle} 14T${inner} 10.6Z`;
      };
      return [
        { d: pane(-1) + pane(1), fill: "felt", stroke: "felt", width: 0.9 },
        { d: "M9.6 8.9H14.4", stroke: "felt", width: 1.4 },
        ...(small
          ? []
          : [{ d: "M7.3 12.2L9 9.9M13.7 12.2L15.4 9.9", stroke: "white" as const, width: 0.7, opacity: 0.55 }]),
      ];
    }
    case "headphones": {
      const cup = other(color, "orange", "blue");
      const cups = [0.6, 23.4].map((x) => `M${x} 9.7V14.3`).join("");
      return [
        { d: BAND[blob] ?? BAND[0]!, stroke: "felt", width: 1.5 },
        { d: cups, stroke: "felt", width: 3.6 },
        { d: [1.9, 22.1].map((x) => `M${x} 9.9V14.1`).join(""), stroke: cup, width: 2 },
      ];
    }
    case "cap": {
      const cloth = other(color, "orange", "blue");
      return [
        {
          d: `M${left} 5.2C${left} -.8 ${mid - 4} -2.4 ${mid} -2.4S${right} -.8 ${right} 5.2Q${mid} 3.3 ${left} 5.2Z`,
          fill: cloth,
        },
        {
          d: `M${mid - 1} 4.3Q${right - 1} 3.4 ${right + 4} 5.3Q${right + 4.4} 6.5 ${right + 2} 6.3Q${mid + 4} 5.2 ${mid - 1} 5.6Z`,
          fill: "felt",
        },
        { d: circle(mid, -2.5, 0.8), fill: "felt" },
      ];
    }
    case "beanie": {
      const wool = other(color, "pink", "teal");
      const fold = `M${left} 2.2Q${mid} .9 ${right} 2.2L${right + 0.2} 5Q${mid} 3.5 ${left - 0.2} 5Z`;
      const ribs = [-0.66, -0.33, 0, 0.33, 0.66]
        .map((at) => `M${mid + at * half} ${2 + at * at}V${4 + at * at}`)
        .join("");
      return [
        { d: circle(mid, -4.6, 2), fill: wool },
        { d: circle(mid, -4.6, 2), fill: "white", opacity: 0.35 },
        {
          d: `M${left + 0.4} 3C${left + 0.6} -2.4 ${mid - 3.6} -3.6 ${mid} -3.6S${right - 0.6} -2.4 ${right - 0.4} 3Z`,
          fill: wool,
        },
        { d: fold, fill: wool, stroke: wool, width: 0.8 },
        { d: fold, fill: "ink", stroke: "ink", width: 0.8, opacity: 0.22 },
        ...(small ? [] : [{ d: ribs, stroke: "ink" as const, width: 0.5, opacity: 0.3 }]),
      ];
    }
    case "top-hat":
      return [
        { d: `M${mid - 4.2} 2.8L${mid - 4.7} -4.6Q${mid} -5.6 ${mid + 4.7} -4.6L${mid + 4.2} 2.8Z`, fill: "felt" },
        { d: `M${mid - 4.2} 1.3Q${mid} .5 ${mid + 4.2} 1.3`, stroke: other(color, "pink", "orange"), width: 1.7 },
        { d: `M${mid - 7} 3.4Q${mid} 1.9 ${mid + 7} 3.4`, stroke: "felt", width: 1.7 },
      ];
    case "grad-cap": {
      const thread = other(color, "orange", "pink");
      return [
        { d: `M${mid - 5} -.4V3.6Q${mid} 1.9 ${mid + 5} 3.6V-.4Z`, fill: "felt" },
        { d: `M${mid} -4.6L${mid + 9.5} -1.3L${mid} 2L${mid - 9.5} -1.3Z`, fill: "felt", stroke: "felt", width: 0.8 },
        { d: `M${mid} -1.3L${mid + 7.5} -.4V3.4`, stroke: thread, width: small ? 1.2 : 0.8 },
        { d: `M${mid + 7.5} 3.4V5`, stroke: thread, width: 2 },
      ];
    }
    case "bow-tie": {
      const silk = other(color, "pink", "blue");
      return [
        {
          d: "M12 21.3L7.3 18.9Q6.3 18.8 6.3 19.8V22.8Q6.3 23.8 7.3 23.7ZM12 21.3L16.7 18.9Q17.7 18.8 17.7 19.8V22.8Q17.7 23.8 16.7 23.7Z",
          fill: silk,
          stroke: silk,
          width: 0.6,
        },
        { d: "M12 20.7V21.9", stroke: "felt", width: 2.2 },
      ];
    }
    case "scarf": {
      const wool = other(color, "orange", "pink");
      return [
        { d: "M16 20.5L18.8 20L19.6 25.2L16.6 25.6Z", fill: wool, stroke: wool, width: 0.8 },
        { d: WRAP[blob] ?? WRAP[0]!, fill: wool },
        { d: "M16.7 23.7L19.3 23.3", stroke: "white", width: 0.7, opacity: 0.8 },
      ];
    }
  }
}

export function accessoryPlace(follows: Follows, { head, lid, body, hat }: Omit<FaceValues, "eye">, small: boolean) {
  "worklet";
  if (follows === "brow") {
    const up = 1 - Math.max(0, Math.min(1, lid.arc));
    return { x: head.fx * (1 - up * 0.5), y: head.fy + 0.4 - up * 8.2, r: up * (hat.hr - body.r) };
  }
  if (follows === "eyes") return { x: head.fx, y: head.fy + (small ? 0.5 : 0), r: 0 };
  const late = hat.hr - body.r;
  if (follows === "body") return { x: 0, y: 0, r: late * 0.2 };
  return {
    x: hat.hx - body.x + head.fx * 0.3,
    y: Math.min(0.6, hat.hy - body.y) + head.fy * 0.3 - hat.tip * 2,
    r: late + hat.tip * 14,
  };
}
