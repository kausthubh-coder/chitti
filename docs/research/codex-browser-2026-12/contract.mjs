import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const bytes = readFileSync(resolve(process.argv[2], "docs/api.json"));
assert.equal(
  createHash("sha256").update(bytes).digest("hex"),
  "73416fbb2588d5800d92ea8ffe17be76472eb71f21473702118205ebac3fe3fb",
);
const api = JSON.parse(bytes);
const signatures = [];
const matrix = ["member\tiab\textension\tcdp\tmcpapps\tdocumented"];
const clean = (text) => text.replace(/\s*\/\/[^\n]*/g, "").trim();
for (const [name, members] of Object.entries(api.interfaces)) {
  signatures.push("export interface " + name + " {");
  for (const [key, member] of Object.entries(members)) {
    const flags = ["iab", "extension", "cdp", "mcpapps"].map((type) =>
      member.unsupportedByDefaultIn?.includes(type) ? "off" : "default",
    );
    matrix.push(
      [name + "." + key, ...flags, member.documented === false ? "hidden" : "unspecified or true"].join("\t"),
    );
    for (const declaration of member.declarations) signatures.push("  " + clean(declaration.text));
  }
  signatures.push("}", "");
}
const inferred = {
  BrowserAuthField:
    "{ id: string; label: string; type: string; required: boolean; selector: string; autocomplete?: string | null }",
  BrowserAuthOption: "{ id: string; label: string; selector?: string; field_ids?: string[] }",
  BrowserAuthSubmit: '{ selector: string; action: "click" | "press_enter" }',
  BrowserAuthHandoffOptions:
    "{ origin: string; fields: BrowserAuthField[]; options?: BrowserAuthOption[]; submit?: BrowserAuthSubmit; account_identifier?: string; qr_code?: true; otpHandle?: string }",
};
for (const [name, declaration] of Object.entries(api.types)) {
  const rendered = clean(declaration.text);
  signatures.push(
    "export " + (Object.hasOwn(inferred, name) ? "type " + name + " = " + inferred[name] + ";" : rendered),
    "",
  );
}
const outputs = { "browser.d.ts": signatures.join("\n"), "availability.tsv": matrix.join("\n") + "\n" };
if (Object.hasOwn(outputs, process.argv[3])) process.stdout.write(outputs[process.argv[3]]);
else {
  for (const [name, value] of Object.entries(outputs))
    assert.equal(readFileSync(new URL(name, import.meta.url), "utf8").replaceAll("\r\n", "\n"), value);
  console.log("PASS", matrix.length - 1, "members and", Object.keys(api.types).length, "supporting types");
}
