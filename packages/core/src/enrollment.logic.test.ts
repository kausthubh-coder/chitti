import { expect, test } from "bun:test";
import { countdownLabel, formatEnrollmentCode } from "./enrollment.logic";

test("a typed code is grouped in fours and fixes letters people mix up", () => {
  expect(formatEnrollmentCode("ab12cd34ef56gh78")).toBe("AB12-CD34-EF56-GH78");
  expect(formatEnrollmentCode("abo1 il2u")).toBe("AB01-112");
  expect(formatEnrollmentCode("AB12-CD34-EF56-GH78-ZZZZ")).toBe("AB12-CD34-EF56-GH78");
  expect(formatEnrollmentCode("ab12-")).toBe("AB12");
  expect(formatEnrollmentCode("")).toBe("");
});

test("the code countdown shows minutes and seconds and stops at zero", () => {
  expect(countdownLabel(10 * 60_000, 0)).toBe("10:00");
  expect(countdownLabel(61_500, 0)).toBe("1:01");
  expect(countdownLabel(0, 5_000)).toBe("0:00");
});
