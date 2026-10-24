import { mkdirSync } from "node:fs";
import { loadConfig } from "./config.ts";
import { startHttp } from "./http/server.ts";

const config = loadConfig();
mkdirSync(config.home, { recursive: true });
const server = startHttp(config);
console.log(`chitti listening on http://${server.hostname}:${server.port} (home ${config.home})`);
