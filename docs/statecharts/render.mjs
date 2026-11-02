import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { render } from "pele";

const forPage = (text) =>
  text
    .replace(/^---\ntitle:.*\n---\n/, "")
    .replace(/^ {2}(s\d+) --> \1: .*\n/gm, "")
    .replace(/(lg\d+): Breaks .*/, "$1: Breaks a rule")
    .replace(/(lg\d+): Path to the .*/, "$1: Shortest path to a broken rule");

for (const path of process.argv.slice(2)) {
  const name = basename(dirname(path));
  const { svg } = await render(forPage(readFileSync(path, "utf8")), {
    limit: 1_000_000,
    outputLimit: 8_000_000,
    maxEdges: 10_000,
  });
  writeFileSync(`${name}.svg`, svg);
}
