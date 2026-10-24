import { expect, test } from "bun:test";
import { loadConfig } from "./config.ts";

test("the lab seed always runs on fake harnesses, because its chats are made up", () => {
  expect(loadConfig({ PORT: "5000", CHITTI_SEED: "lab", CHITTI_HARNESS: "real" }).harness).toBe("fake");
  expect(loadConfig({ PORT: "5000", CHITTI_HARNESS: "real" }).harness).toBe("real");
  expect(() => loadConfig({})).toThrow("PORT is not set");
});
