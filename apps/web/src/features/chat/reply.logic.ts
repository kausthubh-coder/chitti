const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function speechClips(text: string) {
  const parts: string[] = [];
  let chunk = "";
  let pause = 0;
  for (const { segment } of graphemes.segment(text.trim())) {
    const limit = parts.length ? 1500 : 280;
    if (chunk.length && chunk.length + segment.length > limit) {
      const end = pause > limit / 2 ? pause : chunk.length;
      const next = chunk.slice(0, end).trim();
      if (next) parts.push(next);
      chunk = chunk.slice(end);
      pause = 0;
    }
    chunk += segment;
    if (/\s/u.test(segment)) pause = chunk.length;
  }
  if (chunk.trim()) parts.push(chunk.trim());
  return parts;
}

export function pullRequest(text: string) {
  const target = text.trim();
  const match = /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]*)\/([a-z0-9_.-]+)\/pull\/([1-9]\d*)\/?$/i.exec(target);
  if (!match || match[2] === "." || match[2] === "..") return null;
  return { href: target, repository: `${match[1]}/${match[2]}`, number: match[3]! };
}
