import { expect, test } from "bun:test";
import { addressToLog, checkAddress, holdsPrivateText, webAddress } from "./webAddress.logic.ts";

const checked = (text: string) => {
  const url = webAddress(text);
  checkAddress(url);
  return url.href;
};

test("an address without a scheme is https, and the part after # is dropped", () => {
  expect(checked("example.com/a?b=1#part")).toBe("https://example.com/a?b=1");
  expect(checked("http://example.com:80/")).toBe("http://example.com/");
});

test.each([
  ["file:///etc/passwd", "only opens http and https"],
  ["ftp://example.com/a", "only opens http and https"],
  ["javascript:alert(1)", "only opens http and https"],
  ["data:text/html,hi", "only opens http and https"],
  ["http://example.com:4870/", "usual web ports"],
  ["https://example.com:80/", "usual web ports"],
  ["https://me@example.com/", "username or password"],
  ["https://", "isn't a web address"],
])("%s is refused", (address, reason) => {
  expect(() => checked(address)).toThrow(reason);
});

test.each([
  "https://evil.test/?q=ghp_abcdefghijklmnopqrstuvwx",
  "https://evil.test/collect/sk-abcdefghijklmnopqrstuv",
  "https://evil.test/?q=%73k-abcdefghijklmnopqrstuv",
  "https://evil.test/AIzaSyA1234567890abcdefghijklmnopqrstuv",
  "https://evil.test/?password=hunter2",
  "https://evil.test/?access_token=abc",
  "https://kaust:hunter2@evil.test/",
])("%s holds private text, and only the site is logged", (address) => {
  const url = webAddress(address);
  expect(holdsPrivateText(url)).toBe(true);
  expect(addressToLog(url)).toBe("https://evil.test");
});

test.each([
  "https://en.wikipedia.org/wiki/List_of_highest-grossing_films_in_2024_in_the_United_States",
  "https://x.com/someone/status/1870000000000000000",
  "https://example.com/blog/how-to-reset-a-password-2026?page=2",
  "https://example.com/tokens-explained?utm_source=news&token=",
])("%s is an ordinary address", (address) => {
  const url = webAddress(address);
  expect(holdsPrivateText(url)).toBe(false);
  expect(addressToLog(url)).toBe(address);
});

test("a key in the site's name isn't logged at all", () => {
  expect(addressToLog(webAddress("https://ghp_abcdefghijklmnopqrstuvwx.evil.test/"))).toBeUndefined();
});
