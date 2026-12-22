export function scriptFrames(error: unknown): string | null {
  if (!(error instanceof Error) || !error.stack) return null;
  const words = error.stack.lastIndexOf(error.message);
  const frames = error.stack
    .slice(words < 0 ? 0 : words + error.message.length)
    .split("\n")
    .filter((line) => /^\s+at \S/.test(line))
    .slice(0, 40);
  return `${error.name}\n${frames.join("\n")}`.slice(0, 6000);
}
