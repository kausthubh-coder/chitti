import { expect, test } from "bun:test";
import { isTailscaleDaemon, peerPidFromNetstat, peerPidFromSs } from "./whoIs.logic.ts";

const NETSTAT = `Active Internet connections (including servers)
Proto Recv-Q Send-Q  Local Address                                 Foreign Address                               (state)          rxbytes      txbytes  rhiwat  shiwat          process:pid    state  options           gencnt    flags   flags1 usecnt rtncnt fltrs
tcp4       0      0  127.0.0.1.4870         127.0.0.1.49477        ESTABLISHED          510            0  408128  146988              bun:34042  00102 00000004 00000000003a4e5f 00000081 01000800      2      0 000000
tcp4       0      0  127.0.0.1.49477        127.0.0.1.4870         ESTABLISHED            0          229  408300  146988 io.tailscale.ipn:547    00182 00000008 00000000003a4e5e 00000080 04000900      2      0 000000
tcp4       0      0  127.0.0.1.49478        127.0.0.1.4870         ESTABLISHED            0           78  408300  146988             curl:34062  00102 00000008 00000000003a4e7c 00000081 04000900      2      0 000000
tcp4       0      0  127.0.0.1.49479        127.0.0.1.4870         ESTABLISHED            0           78  408300  146988    Google Chrome H:812  00102 00000008 00000000003a4e7c 00000081 04000900      2      0 000000
tcp4       0      0  127.0.0.1.49480        127.0.0.1.4870         FIN_WAIT_2             0           78  408300  146988             curl:34070  00102 00000008 00000000003a4e7c 00000081 04000900      2      0 000000
tcp4       0      0  *.4870                 *.*                    LISTEN                 0            0  131072  131072              bun:34042  00000 00000006 0000000000000001 00000000 00000800      1      0 000000
`;

test("netstat names the process on the client end of a localhost connection to the server", () => {
  expect(peerPidFromNetstat(NETSTAT, 49477, 4870)).toBe(547);
  expect(peerPidFromNetstat(NETSTAT, 49478, 4870)).toBe(34062);
  expect(peerPidFromNetstat(NETSTAT, 49479, 4870)).toBe(812);
  expect(peerPidFromNetstat(NETSTAT, 49477, 4871)).toBeNull();
  expect(peerPidFromNetstat(NETSTAT, 49480, 4870)).toBeNull();
});

test("ss names the process on the client end of a localhost connection to the server", () => {
  const ss = `ESTAB 0      0          127.0.0.1:41234     127.0.0.1:4870  users:(("bun",pid=1234,fd=12))
ESTAB 0      0          127.0.0.1:4870      127.0.0.1:41234 users:(("bun",pid=999,fd=20))
ESTAB 0      0          127.0.0.1:41240     127.0.0.1:4870
`;
  expect(peerPidFromSs(ss, 41234, 4870)).toBe(1234);
  expect(peerPidFromSs(ss, 41240, 4870)).toBeNull();
  expect(peerPidFromSs(ss, 41299, 4870)).toBeNull();
});

test("only a root-owned Tailscale daemon counts as the Tailscale proxy", () => {
  const extension =
    "/Library/SystemExtensions/98EAD56B-1B1F-4FE6-A70D-F14E43246829/io.tailscale.ipn.macsys.network-extension.systemextension/Contents/MacOS/io.tailscale.ipn.macsys.network-extension";
  expect(isTailscaleDaemon(`    0 ${extension}\n`)).toBe(true);
  expect(isTailscaleDaemon("    0 /opt/homebrew/bin/tailscaled\n")).toBe(true);
  expect(isTailscaleDaemon(`  501 ${extension}\n`)).toBe(false);
  expect(isTailscaleDaemon("  501 /Applications/Tailscale.app/Contents/MacOS/Tailscale\n")).toBe(false);
  expect(isTailscaleDaemon("  501 /Users/dabot/.chitti/bots/infra/tailscaled\n")).toBe(false);
  expect(isTailscaleDaemon("    0 /usr/sbin/sshd\n")).toBe(false);
  expect(isTailscaleDaemon("")).toBe(false);
});
