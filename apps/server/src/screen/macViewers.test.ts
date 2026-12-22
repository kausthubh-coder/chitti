import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DESKTOP, HUMAN, type Lease } from "@chitti/core/protocol";
import { openEventLog } from "../events/eventLog.ts";
import { createMacViewers } from "./macViewers.ts";

test("the Mac goes back to the bots once he has been gone for the grace time, and not while he is watching", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-mac-viewers-"));
  const log = openEventLog(join(dir, "events.sqlite"));
  const hold = (epoch: number) => log.append({ type: "lease.changed", resource: DESKTOP, holder: HUMAN, epoch });
  const given: number[] = [];
  const giveBack = (_heldMs: number, lease: Lease) => {
    given.push(lease.epoch);
    log.append({ type: "lease.changed", resource: DESKTOP, holder: null, epoch: lease.epoch });
  };
  let viewers = createMacViewers({ log, giveBack, graceMs: 60 });
  try {
    const leave = viewers.watch();
    hold(1);
    await Bun.sleep(150);
    expect(given).toEqual([]);
    leave();
    const comeBack = viewers.watch();
    await Bun.sleep(150);
    expect(given).toEqual([]);
    comeBack();
    await Bun.sleep(150);
    expect(given).toEqual([1]);
    hold(2);
    viewers.close();
    await Bun.sleep(150);
    expect(given).toEqual([1]);
    viewers = createMacViewers({ log, giveBack, graceMs: 60 });
    await Bun.sleep(150);
    expect(given).toEqual([1, 2]);
  } finally {
    viewers.close();
    log.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
