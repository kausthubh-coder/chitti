import { expect, test } from "bun:test";
import { newPassword, passwordRules } from "./newPassword.logic.ts";

const rules = (text: string, min = -1, max = -1) => {
  const { length, symbols } = passwordRules({ text, min, max });
  return [length, symbols];
};
const USUAL = "!@#$%*";

test("a new password is 16 characters with every kind, unless the page says otherwise", () => {
  expect(rules("Create a password")).toEqual([16, USUAL]);
  expect(rules("At least 8 characters, one capital letter, one number and one special character")).toEqual([16, USUAL]);
  expect(rules("Password must not be longer than 18 characters.")).toEqual([16, USUAL]);
  expect(rules("Your password must be 8-12 characters")).toEqual([12, USUAL]);
  expect(rules("12 characters or fewer")).toEqual([12, USUAL]);
  expect(rules("Maximum length: 14")).toEqual([14, USUAL]);
  expect(rules("Use at least 20 characters")).toEqual([20, USUAL]);
  expect(rules("", 18)).toEqual([18, USUAL]);
  expect(rules("", -1, 10)).toEqual([10, USUAL]);
  expect(rules("Use letters and numbers only")).toEqual([16, ""]);
  expect(rules("It cannot contain special characters")).toEqual([16, ""]);
  expect(rules("One special character (!, @, #, or $)")).toEqual([16, "!@#$"]);
});

test("rules about other fields don't shorten it", () => {
  expect(rules("Phone: no more than 10 digits. No more than 2 repeated characters.")).toEqual([16, USUAL]);
});

test("every password has each kind of character, exactly the length asked for, and is new each time", () => {
  const made = Array.from({ length: 500 }, () => newPassword({ length: 8, symbols: "#$" }));
  for (const password of made)
    expect(password).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[#$])[a-zA-Z\d][a-zA-Z\d#$]{7}$/);
  expect(new Set(made).size).toBe(500);
  expect(newPassword({ length: 16, symbols: "" })).toMatch(/^[a-zA-Z\d]{16}$/);
});
