import { expect, test } from "bun:test";
import { pageUrl, pdfPageCount, requestedSegments, rootHolding, savedText, servedSegments } from "./makePdf.logic.ts";

const get = (target: string, method = "GET") => `${method} ${target} HTTP/1.1\r\nHost: x\r\n\r\n`;

test("the page server answers only GETs for its own made-up host, as a proxy sees them", () => {
  expect(requestedSegments(get("http://chitti-pdf.invalid/output/acme/cv.html"))).toEqual([
    "output",
    "acme",
    "cv.html",
  ]);
  expect(requestedSegments(get("http://chitti-pdf.invalid/fonts/My%20Font.woff2?v=2#x"))).toEqual([
    "fonts",
    "My Font.woff2",
  ]);
  expect(requestedSegments(get("http://127.0.0.1:4870/api/state"))).toBeNull();
  expect(requestedSegments(get("http://localhost/x"))).toBeNull();
  expect(requestedSegments(get("http://chitti-pdf.invalid:8080/cv.html"))).toBeNull();
  expect(requestedSegments(get("https://chitti-pdf.invalid/cv.html"))).toBeNull();
  expect(requestedSegments(get("http://user:pw@chitti-pdf.invalid/cv.html"))).toBeNull();
  expect(requestedSegments(get("chitti-pdf.invalid:443", "CONNECT"))).toBeNull();
  expect(requestedSegments(get("http://chitti-pdf.invalid/cv.html", "POST"))).toBeNull();
  expect(requestedSegments(get("/cv.html"))).toBeNull();
});

test("the page server refuses dot segments, escapes and folders", () => {
  expect(requestedSegments(get("http://chitti-pdf.invalid/a/%2e%2e/%2E%2E/../secret"))).toEqual(["secret"]);
  expect(requestedSegments(get("http://chitti-pdf.invalid/a/%2E%2E%2Fb"))).toBeNull();
  expect(requestedSegments(get("http://chitti-pdf.invalid/.env"))).toBeNull();
  expect(requestedSegments(get("http://chitti-pdf.invalid/.git/config"))).toBeNull();
  expect(requestedSegments(get("http://chitti-pdf.invalid/a%5Cb"))).toBeNull();
  expect(requestedSegments(get("http://chitti-pdf.invalid/a%00b"))).toBeNull();
  expect(requestedSegments(get("http://chitti-pdf.invalid/%E0%A4%A"))).toBeNull();
  expect(requestedSegments(get("http://chitti-pdf.invalid/output/"))).toBeNull();
  expect(requestedSegments(get("http://chitti-pdf.invalid/"))).toBeNull();
});

test("a served path stays inside its root, with no hidden segment", () => {
  expect(servedSegments("/u/dev/co/output/cv.html", "/u/dev/co")).toEqual(["output", "cv.html"]);
  expect(servedSegments("/u/dev/co", "/u/dev/co")).toBeNull();
  expect(servedSegments("/u/dev/cop/cv.html", "/u/dev/co")).toBeNull();
  expect(servedSegments("/u/dev/co/.git/config", "/u/dev/co")).toBeNull();
  expect(servedSegments("/u/dev/other/cv.html", "/u/dev/co")).toBeNull();
  expect(pageUrl(["output", "my cv.html"])).toBe("http://chitti-pdf.invalid/output/my%20cv.html");
});

test("the root holding a path is the deepest allowed folder around it", () => {
  const roots = ["/u/.chitti/bots/jobs", "/u/dev", "/u/dev/co"];
  expect(rootHolding("/u/dev/co/output/cv.html", roots)).toBe("/u/dev/co");
  expect(rootHolding("/u/dev/notes/cv.html", roots)).toBe("/u/dev");
  expect(rootHolding("/u/.chitti/bots/jobs/files/cv.html", roots)).toBe("/u/.chitti/bots/jobs");
  expect(rootHolding("/u/.chitti/bots/jobsx/cv.html", roots)).toBeNull();
  expect(rootHolding("/u/Documents/cv.html", roots)).toBeNull();
});

test("the page count reads page objects, not the page tree", () => {
  const pdf = (body: string) => new TextEncoder().encode(body);
  expect(pdfPageCount(pdf("<< /Type /Pages /Count 1 >> << /Type /Page /Parent 1 0 R >>"))).toBe(1);
  expect(pdfPageCount(pdf("<</Type/Pages>><</Type/Page>><</Type /Page>><</Type\n/Page/Parent 1 0 R>>"))).toBe(3);
  expect(pdfPageCount(pdf("<< /Type /PageLabel >>"))).toBe(0);
});

test("the answer says where the PDF went, with ~, its pages and size", () => {
  expect(savedText("/Users/k/dev/career-ops/output/acme/cv.pdf", 1, 86_016)).toBe(
    "Saved ~/dev/career-ops/output/acme/cv.pdf: 1 page, 84 KB.",
  );
  expect(savedText("/Users/k/dev/career-ops/cv.pdf", 2, 3_250_000)).toBe(
    "Saved ~/dev/career-ops/cv.pdf: 2 pages, 3.1 MB.",
  );
  expect(savedText("/tmp/cv.pdf", 3, 10)).toBe("Saved /tmp/cv.pdf: 3 pages, 1 KB.");
});
