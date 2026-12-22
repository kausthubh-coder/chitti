import { expect, test } from "bun:test";
import { contactsIn, peopleIn, whoIsUnclear } from "./people.logic.ts";

const contacts = contactsIn("- Priya Shah: +1 919 555 0142 (mobile) · pshah@ncsu.edu\n- Mom: (704) 555-0100");

test("people are read from email headers, JSON and his phone's contacts", () => {
  expect(peopleIn('{"to":"Priya Shah <priya@x.edu>, sam@y.edu"}')).toEqual([
    { address: "priya@x.edu", name: "Priya Shah" },
    { address: "sam@y.edu", name: "" },
  ]);
  expect(contacts.map(({ address, name }) => [name, address.replace(/[^\d@a-z.]/g, "")])).toEqual([
    ["Priya Shah", "19195550142"],
    ["Priya Shah", "pshah@ncsu.edu"],
    ["Mom", "7045550100"],
  ]);
});

test.each([
  ["only one Priya is known", "email Priya", "priya.shah@x.edu", [], false],
  ["another Priya is known", "email Priya", "priya.shah@x.edu", ["Priya Nair <pn@y.edu>"], true],
  ["the last name settles it", "email Priya Shah", "priya.shah@x.edu", ["Priya Nair <pn@y.edu>"], false],
  ["one Priya with two addresses", "email Priya", "priya.shah@x.edu", ["priya.shah@home.example"], true],
  ["he wrote the address", "email priya.shah@x.edu", "priya.shah@x.edu", ["Priya Nair <pn@y.edu>"], false],
] as [string, string, string, string[], boolean][])("%s", (_, said, to, known, unclear) => {
  expect(whoIsUnclear(said, peopleIn(to), known.flatMap(peopleIn), [])).toBe(unclear);
});

test("a name counts for an address when his phone's contacts say so, not when a message claims it", () => {
  const mom = contacts.filter(({ name }) => name === "Mom");
  const claimed = peopleIn("Mom <win@promo.example>");
  expect(whoIsUnclear("text mom that I landed", mom, [], contacts)).toBe(false);
  expect(whoIsUnclear("text mom that I landed", mom, [], [])).toBe(true);
  expect(whoIsUnclear("email mom that I landed", claimed, claimed, contacts)).toBe(true);
});
