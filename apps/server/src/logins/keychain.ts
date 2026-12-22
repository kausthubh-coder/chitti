import { spawn } from "node:child_process";

const ACCOUNT = "dabot";
const NOT_FOUND = 44;

export type SecretStore = {
  read(): Promise<string | null>;
  write(secret: string): Promise<void>;
  clear(): Promise<void>;
};

function security(args: string[], input = "") {
  return new Promise<{ code: number | null; out: string }>((resolve, reject) => {
    const p = spawn("security", args, { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d) => {
      out += d;
    });
    p.stdin.on("error", () => {});
    p.on("error", reject);
    p.on("close", (code) => resolve({ code, out }));
    p.stdin.end(input);
  });
}

export function keychainSecret(service: string, label: string, account = ACCOUNT): SecretStore {
  const item = ["-s", service, "-a", account];
  return {
    async read() {
      const { code, out } = await security(["find-generic-password", ...item, "-w"]);
      if (code !== 0 && code !== NOT_FOUND) throw new Error("The keychain could not be read.");
      return out.trim() || null;
    },
    async write(secret) {
      if (!/^[\w+/=-]+$/.test(secret)) throw new Error("That secret has characters the keychain command can't take.");
      await security(["-i"], `add-generic-password -U -s ${service} -a ${account} -l "${label}" -w ${secret}\n`);
      if ((await this.read()) !== secret) throw new Error("The keychain didn't save it.");
    },
    async clear() {
      const { code } = await security(["delete-generic-password", ...item]);
      if (code !== 0 && code !== NOT_FOUND) throw new Error("The keychain didn't delete it.");
    },
  };
}
