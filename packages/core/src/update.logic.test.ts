import { expect, test } from "bun:test";
import { offersGitHub, releasePage, updateView } from "./update.logic.ts";

const MB60 = 59_946_689;

test("the update banner shows download progress, then an Update button, and can bring the prompt back", () => {
  expect(updateView("downloading", MB60, 0)).toEqual({
    note: "Downloading, 0% of 60 MB",
    label: "Downloading",
    action: null,
  });
  expect(updateView("downloading", MB60, MB60 / 2)).toEqual({
    note: "Downloading, 50% of 60 MB",
    label: "Downloading",
    action: null,
  });
  expect(updateView("downloading", MB60, MB60).note).toBe("Downloading, 99% of 60 MB");
  expect(updateView("ready", MB60, MB60)).toEqual({
    note: "Downloaded. Tap Update to install it.",
    label: "Update",
    action: "install",
  });
  expect(updateView("confirm", MB60, MB60)).toEqual({
    note: "Confirm in Android's prompt. Closed it? Tap Install.",
    label: "Install",
    action: "prompt",
  });
  expect(updateView("cancelled", MB60, MB60).action).toBe("install");
  expect(updateView("download-failed", MB60, 10)).toEqual({
    note: "The download stopped. Tap Retry.",
    label: "Retry",
    action: "download",
  });
  expect(updateView("idle", MB60, 0)).toEqual({ note: "60 MB from the Mac", label: "Download", action: "download" });
});

test("a stalled download, failed install or cancel offers the GitHub release page instead", () => {
  expect(releasePage("0.7.1")).toBe("https://github.com/kausthubh-coder/chitti/releases/tag/v0.7.1");
  expect(offersGitHub("download-failed")).toBe(true);
  expect(offersGitHub("cancelled")).toBe(true);
  expect(offersGitHub("downloading")).toBe(false);
  expect(offersGitHub("ready")).toBe(false);
});
