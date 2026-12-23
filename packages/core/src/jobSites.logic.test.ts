import { expect, test } from "bun:test";
import { addressOf, careerSiteName, employerIn, isJobSite, mailedFrom, sharedByEmployers } from "./jobSites.logic.ts";
import type { Rule, RunOrigin } from "./protocol.ts";
import { type Act, decide } from "./rules.logic.ts";

const HALDEN = "https://halden.wd5.myworkdayjobs.com/en-US/careers/login";
const chat: RunOrigin = { type: "chat" };
const says = (site: string, extra: Partial<Act> = {}, rules: Rule[] = []) =>
  decide(Object.fromEntries(rules.map((rule) => [rule.id, rule])), {
    botId: "jobs",
    kinds: ["account"],
    place: { site },
    origin: chat,
    jobAccounts: true,
    ...extra,
  });
const rule = (says: Rule["says"], site: string): Rule => ({
  id: `${says}-${site}`,
  savedAt: 1,
  botId: null,
  says,
  kinds: ["submit", "other"],
  where: site ? { type: "site", site } : { type: "anywhere" },
});

test("only the known application systems count as job sites, by their own address over HTTPS", () => {
  for (const site of [
    HALDEN,
    "https://halden.myworkdayjobs.com/careers",
    "https://wd5.myworkdaysite.com/recruiting/halden/careers",
    "https://career5.successfactors.eu/career?company=HALDEN",
    "https://halden.fa.us2.oraclecloud.com/hcmUI/CandidateExperience",
    "https://halden.taleo.net/careersection/2/jobdetail.ftl",
    "https://careers-halden.icims.com/jobs/12/login",
  ])
    expect([site, isJobSite(site)]).toEqual([site, true]);
  for (const site of [
    "https://halden.example/jobs",
    "http://halden.wd5.myworkdayjobs.com/login",
    "https://halden.wd5.myworkdayjobs.com.evil.example/login",
    "https://myworkdayjobs.com",
    "https://wd5.myworkdayjobs.com/halden",
    "https://www.icims.com/signup",
    "https://evil.example/?halden.wd5.myworkdayjobs.com",
    "https://halden.wd5.myworkdayjobs.com@evil.example/login",
    "https://halden.wd5.myworkdayjobs.com:8443/login",
    "https://console.us2.oraclecloud.com/signup",
  ])
    expect([site, isJobSite(site)]).toEqual([site, false]);
});

test("on an address many employers share, the page's own address names the employer", () => {
  expect(sharedByEmployers("halden.wd5.myworkdayjobs.com")).toBe(false);
  expect(sharedByEmployers("career5.successfactors.eu")).toBe(true);
  expect(employerIn("https://career5.successfactors.eu/career?company=Halden&lang=en")).toBe("halden");
  expect(employerIn("https://career5.successfactors.eu/portalcareer")).toBeNull();
  expect(employerIn("https://wd5.myworkdaysite.com/en-US/recruiting/quill/jobs/login")).toBe("quill");
  expect(addressOf("career5.successfactors.eu/halden")).toBe("https://career5.successfactors.eu/career?company=halden");
  expect(addressOf("wd5.myworkdaysite.com/quill")).toBe("https://wd5.myworkdaysite.com/recruiting/quill");
  expect(addressOf("halden.wd5.myworkdayjobs.com")).toBe("https://halden.wd5.myworkdayjobs.com");
  expect(mailedFrom("halden.wd5.myworkdayjobs.com")).toContain("myworkday.com");
  expect(mailedFrom("halden.example")).toEqual([]);
});

test("his switch covers new accounts on job sites, from chat and his routines, and nothing else", () => {
  expect(says(HALDEN)).toEqual({ says: "does", judge: [] });
  expect(says(HALDEN, { origin: { type: "routine", routineId: "nightly" } }).says).toBe("does");
  expect(says(HALDEN, { origin: { type: "signal", kind: "gmail", signalId: "1" } }).says).toBe("asks");
  expect(says(HALDEN, { origin: { type: "handoff", fromBotId: "inbox" } }).says).toBe("asks");
  expect(says(HALDEN, { jobAccounts: false }).says).toBe("asks");
  expect(says("https://shop.example/signup").says).toBe("asks");
  for (const kind of ["pay", "submit", "send", "post", "delete"] as const)
    expect([kind, says(HALDEN, { kinds: [kind] }).says]).toEqual([kind, "asks"]);
});

test("no saved rule widens it, and a Never on that site still stops it", () => {
  expect(says("https://shop.example/signup", {}, [rule("does", "")])).toEqual({ says: "asks", judge: [] });
  expect(says(HALDEN, { jobAccounts: false }, [rule("does", "")]).says).toBe("asks");
  expect(says(HALDEN, {}, [rule("asks", "")]).says).toBe("does");
  expect(says(HALDEN, {}, [rule("never", "")]).says).toBe("never");
});

test("a career site's name comes from its host or its path, by each system's own layout", () => {
  for (const [address, name] of [
    ["https://qvzk.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/HaldenCareers/job/1", "HaldenCareers"],
    ["https://qvzk.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/sites/HaldenCareers", "HaldenCareers"],
    ["https://qvzk.fa.em2.oraclecloud.com/x/sites/HaldenCareers/job/1", null],
    ["https://qvzk.fa.em2.oraclecloud.com/?at=/hcmUI/CandidateExperience/en/sites/HaldenCareers/", null],
    ["https://halden.taleo.net/careersection/2/jobapply.ftl", "halden"],
    ["https://halden.wd5.myworkdayjobs.com/en-US/careers", "halden"],
    ["https://wd5.myworkdaysite.com/en-US/recruiting/halden/careers", "halden"],
    ["https://careers-halden.icims.com/jobs/1", "halden"],
    ["https://uscareers-halden-labs.icims.com/jobs/1", "halden-labs"],
    ["https://halden.icims.com/jobs/1", "halden"],
    ["https://career8.successfactors.com/career?company=halden", null],
    ["https://halden.example.com/", null],
    ["http://halden.taleo.net/", null],
  ] as const)
    expect([address, careerSiteName(address)]).toEqual([address, name]);
});
