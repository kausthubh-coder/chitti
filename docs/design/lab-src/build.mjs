import { readFileSync, writeFileSync } from "node:fs";
const logo = readFileSync("../logo/final/chitti-icon.svg", "utf8").trim();
const page = readFileSync("lab.src.html", "utf8")
  .replace("/*LAB_CSS*/", () => readFileSync("lab.css", "utf8"))
  .replace("/*BRANDS*/", () => readFileSync("brands.js", "utf8") + "const LOGO = " + JSON.stringify(logo) + ";\n")
  .replace("/*LAB_JS*/", () => readFileSync("lab.js", "utf8"));
writeFileSync("../2026-10-24-chitti-design-lab.html", page);
console.log("built", page.length);
