import { BlockList, isIP } from "node:net";

const NOT_PUBLIC_V4: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["168.63.129.16", 32],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
];

const NOT_PUBLIC_V6: [string, number][] = [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
];

const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");

const notPublic = new BlockList();
for (const [address, bits] of NOT_PUBLIC_V4) notPublic.addSubnet(address, bits, "ipv4");
for (const [address, bits] of NOT_PUBLIC_V6) notPublic.addSubnet(address, bits, "ipv6");

const typeOf = (address: string) => (isIP(address) === 6 ? "ipv6" : "ipv4");

export function isPublicAddress(address: string, ownNetworks: readonly string[] = []): boolean {
  if (!isIP(address) || address.includes("%")) return false;
  const type = typeOf(address);
  if (type === "ipv6" && !publicV6.check(address, type)) return false;
  if (notPublic.check(address, type)) return false;
  const own = new BlockList();
  for (const network of ownNetworks) {
    const [start = "", bits] = network.split("/");
    own.addSubnet(start, Number(bits), typeOf(start));
  }
  return !own.check(address, type);
}
