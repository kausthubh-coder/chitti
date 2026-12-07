export const WHEEL_LIMIT = 8;
export const STEP = 64;

export function wrap(position: number, count: number) {
  return ((position % count) + count) % count;
}

export function wheelOffset(index: number, position: number, count: number) {
  const distance = wrap(index - position, count);
  return distance > count / 2 ? distance - count : distance;
}

export function wheelSlot(
  index: number,
  position: number,
  count: number,
  bloom: number,
  home: number,
  width: number,
  height: number,
  reduceMotion: boolean,
) {
  const distance = wheelOffset(index, reduceMotion ? Math.round(position) : position, count);
  const steps = Math.abs(distance);
  const along = Math.sign(distance) * (68 * Math.min(steps, 1) + 54 * Math.max(steps - 1, 0));
  const size = 54 * (steps <= 1 ? 1 - 0.22 * steps : Math.max(0.56, 0.78 - 0.1 * (steps - 1)));
  const angle = along / 900;
  const x = width / 2 + 900 * Math.sin(angle);
  const y = 46 + 900 * (1 - Math.cos(angle)) + (54 - size) * 0.35;
  const opacity = steps > 3.5 ? 0 : (1 - 0.1 * steps) * Math.min(1, (3.5 - steps) / 0.5);
  if (reduceMotion) return { x, y, size, opacity: opacity * bloom, steps };
  if (index === home)
    return {
      x: 32 + (x - 32) * bloom,
      y: height - 32 + (y - height + 32) * bloom,
      size: 64 + (size - 64) * bloom,
      opacity,
      steps,
    };
  return { x: width / 2 + (x - width / 2) * bloom, y, size, opacity: opacity * bloom ** 2, steps };
}

export function cradlePath(width: number, height: number) {
  const corner = 32;
  const notch = 36;
  const blend = 10;
  const reach = Math.sqrt((notch + blend) ** 2 - (corner - blend) ** 2);
  const centerY = height - corner;
  const left = centerY - reach;
  const bottom = corner + reach;
  const ratio = notch / (notch + blend);
  const first = `${corner + (blend - corner) * ratio},${centerY - reach * ratio}`;
  const second = `${corner + reach * ratio},${centerY + (corner - blend) * ratio}`;
  return [
    `M32,0 L${width - corner},0 A32 32 0 0 1 ${width},32`,
    `L${width},${height - corner} A32 32 0 0 1 ${width - corner},${height}`,
    `L${bottom},${height} A10 10 0 0 1 ${second} A36 36 0 0 0 ${first} A10 10 0 0 1 0,${left}`,
    "L0,32 A32 32 0 0 1 32,0 Z",
  ].join(" ");
}
