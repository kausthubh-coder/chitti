import assert from "node:assert/strict";
import type { Locator } from "playwright-core";

export async function fitsInCard(card: Locator, label: string) {
  const outside = await card.evaluate((root) => {
    const box = root.getBoundingClientRect();
    return [...root.querySelectorAll<HTMLElement>("*")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && (r.left < box.left - 1 || r.right > box.right + 1);
      })
      .map((el) => `${el.className || el.tagName} ${Math.round(el.getBoundingClientRect().right - box.right)}px`);
  });
  assert.deepEqual(outside, [], `${label}: nothing spills out of the card`);
}

export async function readable(card: Locator, label: string) {
  const low = await card.evaluate((root) => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = "#000";
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255] as const;
    };
    const over = (top: readonly number[], under: readonly number[]) =>
      [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!));
    const backdrop = (el: Element) => {
      const layers: (readonly number[])[] = [];
      for (let node: Element | null = el; node; node = node.parentElement) {
        const bg = rgba(getComputedStyle(node).backgroundColor);
        if (bg[3] > 0) layers.push(bg);
        if (bg[3] >= 0.99) break;
      }
      let base: number[] = [...rgba(getComputedStyle(document.body).backgroundColor)].slice(0, 3);
      for (const layer of layers.reverse()) base = over(layer, base);
      return base;
    };
    const lum = (c: readonly number[]) => {
      const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const failures: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement!;
      if (!node.textContent?.trim() || el.closest(".cop i, :disabled, option, [aria-hidden='true']")) continue;
      const bg = backdrop(el);
      const fg = over(rgba(getComputedStyle(el).color), bg);
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
      const ratio = (hi! + 0.05) / (lo! + 0.05);
      if (ratio < 4.5)
        failures.push(`${el.className || el.tagName} "${node.textContent.trim().slice(0, 24)}" ${ratio.toFixed(2)}`);
    }
    return [...new Set(failures)];
  });
  assert.deepEqual(low, [], `${label}: card text has 4.5:1 contrast`);
}
