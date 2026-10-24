import { expect, test } from "bun:test";
import { hostOf, matchesHost, pickLogin } from "./hosts.logic.ts";

test("a saved login matches any page on the same site, never a lookalike", () => {
  expect(hostOf("https://login.tailscale.com/a/991d970150")).toBe("login.tailscale.com");
  expect(hostOf("google.com")).toBe("google.com");
  expect(matchesHost("login.tailscale.com", "tailscale.com")).toBe(true);
  expect(matchesHost("moodle.school.edu", "sso.school.edu")).toBe(true);
  expect(matchesHost("tailscale.com", "tailscale.com.evil.io")).toBe(false);
  expect(matchesHost("bbc.co.uk", "news.bbc.co.uk")).toBe(true);
  expect(matchesHost("bbc.co.uk", "other.co.uk")).toBe(false);
});

test("a login is picked by any of its saved addresses, and an ambiguous or mismatched pick is refused", () => {
  const items = [
    {
      id: "1",
      title: "shib.ncsu.edu",
      category: "LOGIN",
      hosts: ["login.microsoftonline.com", "shib.ncsu.edu"],
    },
    { id: "2", title: "microsoft", category: "LOGIN", hosts: ["account.live.com"] },
    { id: "3", title: "Live", category: "LOGIN", hosts: ["account.live.com", "login.live.com"] },
    { id: "4", title: "kausthubh  - ncsu", category: "IDENTITY", hosts: [] },
  ];
  expect(pickLogin(items, "shib.ncsu.edu", null)).toEqual({ item: items[0]! });
  expect(pickLogin(items, "login.microsoftonline.com", null)).toEqual({ item: items[0]! });
  expect(pickLogin(items, "login.live.com", null)).toEqual({
    error: "several logins match login.live.com (microsoft, Live); pass item",
  });
  expect(pickLogin(items, "login.live.com", "Microsoft")).toEqual({ item: items[1]! });
  expect(pickLogin(items, "login.cengage.com", "microsoft")).toEqual({
    error: 'the "microsoft" login is saved for account.live.com, not login.cengage.com',
  });
  expect(pickLogin(items, "moodle.ncsu.edu", "kausthubh  - ncsu")).toEqual({
    error: '1Password has no login named "kausthubh  - ncsu"',
  });
  expect(pickLogin(items, "gradescope.com", null)).toEqual({ error: "1Password has no login for gradescope.com" });
});
