import { connect, createServer } from "node:net";

const [listen, server, kilobytes] = process.argv.slice(2).map(Number);
if (!listen || !server || !kilobytes) {
  console.error("usage: node scripts/e2e/slow-uplink.mjs <listen port> <server port> <KB/s>");
  process.exit(1);
}

const bytesPerMs = (kilobytes * 1024) / 1000;

let free = Date.now();
createServer((phone) => {
  const mac = connect(server, "127.0.0.1");
  mac.pipe(phone);
  phone.on("data", (bytes) => {
    free = Math.max(free, Date.now()) + bytes.length / bytesPerMs;
    phone.pause();
    setTimeout(() => {
      mac.write(bytes);
      phone.resume();
    }, free - Date.now());
  });
  phone.on("end", () => setTimeout(() => mac.end(), Math.max(0, free - Date.now())));
  for (const [one, other] of [
    [phone, mac],
    [mac, phone],
  ]) {
    one.on("error", () => other.destroy());
    one.on("close", () => other.destroy());
  }
}).listen(listen, "127.0.0.1", () => console.log(`uplink of ${kilobytes} KB/s on :${listen} to :${server}`));
