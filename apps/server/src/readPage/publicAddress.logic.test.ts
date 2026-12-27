import { expect, test } from "bun:test";
import { isPublicAddress } from "./publicAddress.logic.ts";

test.each([
  "127.0.0.1",
  "127.9.9.9",
  "0.0.0.0",
  "10.1.2.3",
  "172.16.0.1",
  "172.31.255.255",
  "192.168.1.1",
  "169.254.169.254",
  "168.63.129.16",
  "100.64.0.1",
  "100.100.100.200",
  "100.127.255.255",
  "192.0.0.192",
  "198.18.0.1",
  "224.0.0.251",
  "239.255.255.250",
  "255.255.255.255",
  "::",
  "::1",
  "::7f00:1",
  "::ffff:127.0.0.1",
  "::ffff:7f00:1",
  "::ffff:8.8.8.8",
  "64:ff9b::7f00:1",
  "64:ff9b::a9fe:a9fe",
  "64:ff9b:1::a00:1",
  "2002:7f00:1::",
  "2001:0:4136:e378:8000:63bf:3fff:fdd2",
  "2001:db8::1",
  "fe80::1",
  "fe80::1%en0",
  "2606:4700::1111%en0",
  "fc00::1",
  "fd7a:115c:a1e0::1",
  "fd00:ec2::254",
  "fec0::1",
  "ff02::1",
  "",
  "localhost",
  "0x7f000001",
])("%s is not a public address", (address) => {
  expect(isPublicAddress(address)).toBe(false);
});

test.each([
  "1.1.1.1",
  "93.184.215.14",
  "100.63.255.255",
  "100.128.0.1",
  "172.32.0.1",
  "2606:4700::1111",
  "2a00:1450::1",
])("%s is a public address", (address) => {
  expect(isPublicAddress(address)).toBe(true);
});

test("the Mac's own networks count as home, also when their addresses look public", () => {
  const own = ["2600:1700:abc:1::5/64", "152.7.10.20/22", "fe80::1/64"];
  expect(isPublicAddress("2600:1700:abc:1::99", own)).toBe(false);
  expect(isPublicAddress("2600:1700:abc:2::99", own)).toBe(true);
  expect(isPublicAddress("152.7.11.1", own)).toBe(false);
  expect(isPublicAddress("152.7.20.1", own)).toBe(true);
});
