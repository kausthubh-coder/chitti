import { expect, test } from "bun:test";
import { drawableLogo, plainPath } from "./logo.logic";

const logo = (inside: string) => `<svg viewBox="0 0 24 24">${inside}</svg>`;

test("a logo keeps its shapes, and percent colors become numbers the phone can draw", () => {
  expect(
    drawableLogo(
      `<?xml version="1.0"?><!-- made by hand --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><title>Mail</title><defs><linearGradient id="a"><stop offset="0.4" style="stop-color:rgb(12.54902%,65.490196%,98.039216%);stop-opacity:1;"/></linearGradient></defs><path fill="url(#a)" data-name="x" d="M0 0h24v24z"/></svg>`,
    ),
  ).toBe(
    logo(
      '<defs><linearGradient id="a"><stop offset="0.4" stop-color="rgb(32,167,250)" stop-opacity="1"/></linearGradient></defs><path fill="url(#a)" d="M0 0h24v24z"/>',
    ),
  );
});

test("line breaks written as codes inside a path are read as spaces", () => {
  expect(drawableLogo(logo('<path d="&#10;  M1,2&#10; C3,4 5,6 7,8&#10; z"/>'))).toBe(
    logo('<path d="M1 2C3 4 5 6 7 8z"/>'),
  );
});

test("a path is written out in full, whatever shorthand it used", () => {
  expect(plainPath("m1 2 3 4-5.5.5")).toBe("m1 2l3 4l-5.5 0.5");
  expect(plainPath("M0 0a5 5 0 01.5.5 5 5 0 1 0 1 1")).toBe("M0 0a5 5 0 0 1 0.5 0.5a5 5 0 1 0 1 1");
});

test("anything the phone's drawing code could stop on is refused", () => {
  for (const path of ["", "L1 2", "M1", "M1 2 3", "M0 0 X 5", "M0 0 A5 5 0 2 0 1 1", "M0 0 L1e99 2", "M0 0 z 5"])
    expect(plainPath(path)).toBeNull();
  for (const inside of [
    '<image href="data:image/png;base64,AA"/>',
    "<style>.a{fill:red}</style>",
    '<path d="M0 0h1" fill="rgb(1 2 3 / 50%)"/>',
    '<rect width="2em" height="1"/>',
    '<g transform="spin(4)"/>',
    "<g>",
    "words",
  ])
    expect(drawableLogo(logo(inside))).toBeNull();
  expect(drawableLogo("<html>not found</html>")).toBeNull();
});
