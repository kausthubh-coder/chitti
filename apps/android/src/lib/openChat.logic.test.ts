import { expect, test } from "bun:test";
import { chatInLink } from "./openChat.logic";

test("a notification's link names the chat to go back to, and the message in it", () => {
  expect(chatInLink("chitti://b/career-ops")).toEqual({ id: "career-ops" });
  expect(chatInLink("chitti:///b/school?item=a%20b")).toEqual({ id: "school", item: "a b" });
});

test("links to anything but a chat are left to the router", () => {
  for (const link of ["chitti:///", "chitti://settings", "chitti://screen/school?mode=take", "chitti://card/school/x"])
    expect(chatInLink(link)).toBeNull();
});
