import { expect, test } from "bun:test";
import { loadConfig } from "./config.ts";

test("the lab seed always runs on fake harnesses, because its chats are made up", () => {
  expect(loadConfig({ PORT: "5000", CHITTI_SEED: "lab", CHITTI_HARNESS: "real" }).harness).toBe("fake");
  expect(loadConfig({ PORT: "5000", CHITTI_HARNESS: "real" }).harness).toBe("real");
  expect(() => loadConfig({})).toThrow("PORT is not set");
});

test("only a checkout's own data may trust every program on this Mac as him", () => {
  const dev = { PORT: "5000", CHITTI_HOME: "/tmp/chitti-dev" };
  expect(loadConfig(dev).trustLocal).toBe(false);
  expect(loadConfig({ ...dev, CHITTI_TRUST_LOCAL: "1" }).trustLocal).toBe(true);
  expect(() => loadConfig({ ...dev, CHITTI_TRUST_LOCAL: "1", PORT: "4870" })).toThrow("production");
  expect(() => loadConfig({ PORT: "5000", CHITTI_TRUST_LOCAL: "1" })).toThrow("production");
  expect(loadConfig({ PORT: "4870" }).trustLocal).toBe(false);
});
