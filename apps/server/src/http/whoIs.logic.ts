export const TAILSCALE_LOGIN = "tailscale-user-login";

export function peerPidFromNetstat(output: string, clientPort: number, serverPort: number): number | null {
  const owners = output
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(
      (cols) =>
        cols[0] === "tcp4" &&
        cols[3] === `127.0.0.1.${clientPort}` &&
        cols[4] === `127.0.0.1.${serverPort}` &&
        cols[5] === "ESTABLISHED",
    )
    .map((cols) => /:(\d+)$/.exec(cols.slice(10).find((col) => /:\d+$/.test(col)) ?? "")?.[1]);
  return owners.length === 1 && owners[0] ? Number(owners[0]) : null;
}

export function peerPidFromSs(output: string, clientPort: number, serverPort: number): number | null {
  const owners = output
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(
      (cols) => cols[0] === "ESTAB" && cols[3] === `127.0.0.1:${clientPort}` && cols[4] === `127.0.0.1:${serverPort}`,
    )
    .map((cols) => /pid=(\d+)/.exec(cols.slice(5).join(" "))?.[1]);
  return owners.length === 1 && owners[0] ? Number(owners[0]) : null;
}

export function isTailscaleDaemon(ps: string) {
  const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(ps);
  if (!match) return false;
  const name = match[2]!.slice(match[2]!.lastIndexOf("/") + 1);
  return Number(match[1]) === 0 && (name === "tailscaled" || name.startsWith("io.tailscale.ipn."));
}
