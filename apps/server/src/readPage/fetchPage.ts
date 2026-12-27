import { lookup } from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { PageProblem } from "./pageProblem.logic.ts";
import { isPublicAddress } from "./publicAddress.logic.ts";
import { checkAddress } from "./webAddress.logic.ts";

export const MAX_PAGE_BYTES = 3 * 1024 * 1024;
export const MAX_REDIRECTS = 5;
const ADDRESSES_TRIED = 3;

const HEADERS = {
  "user-agent": "Mozilla/5.0 (compatible; PageReader/1.0)",
  accept: "text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5",
  "accept-language": "en",
  "accept-encoding": "gzip, br",
};

const DECODERS: Record<string, () => ReturnType<typeof createGunzip>> = {
  gzip: createGunzip,
  "x-gzip": createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
};

export type Network = {
  lookup: (host: string) => Promise<string[]>;
  ownNetworks: () => string[];
  route: (address: string, port: number) => { host: string; port: number };
  answerMs: number;
  totalMs: number;
};

export const internet: Network = {
  lookup: async (host) => (await lookup(host, { all: true })).map(({ address }) => address),
  ownNetworks: () =>
    Object.values(networkInterfaces()).flatMap((all) => (all ?? []).flatMap(({ cidr }) => (cidr ? [cidr] : []))),
  route: (host, port) => ({ host, port }),
  answerMs: 8_000,
  totalMs: 20_000,
};

export type FetchedPage = {
  url: URL;
  status: number;
  type: string;
  botCheck: boolean;
  body: Uint8Array;
  cut: boolean;
};

const bareHost = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");

function untilStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const stop = () => reject(signal.reason);
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });
  return Promise.race([work, promise]).finally(() => signal.removeEventListener("abort", stop));
}

async function publicAddresses(url: URL, network: Network, signal: AbortSignal): Promise<string[]> {
  const host = bareHost(url);
  const found = isIP(host)
    ? [host]
    : await untilStopped(network.lookup(host), signal).catch((error) => {
        if (signal.aborted) throw error;
        throw new PageProblem(`There's no site at ${host}, or its name can't be looked up right now.`);
      });
  if (!found.length) throw new PageProblem(`There's no site at ${host}.`);
  const own = network.ownNetworks();
  if (!found.every((address) => isPublicAddress(address, own)))
    throw new PageProblem(
      `${host} is on this Mac, the home network or Tailscale. read_page only opens public sites.`,
      "refused",
    );
  return found.sort((a, b) => isIP(a) - isIP(b)).slice(0, ADDRESSES_TRIED);
}

function get(url: URL, address: string, network: Network, signal: AbortSignal): Promise<IncomingMessage> {
  const secure = url.protocol === "https:";
  const host = bareHost(url);
  const { promise, resolve, reject } = Promise.withResolvers<IncomingMessage>();
  const request = (secure ? https : http).request(
    {
      ...network.route(address, secure ? 443 : 80),
      method: "GET",
      path: `${url.pathname}${url.search}`,
      headers: { host: url.host, ...HEADERS },
      agent: false,
      signal,
      ...(secure ? { rejectUnauthorized: true, ...(isIP(host) ? {} : { servername: host }) } : {}),
    },
    (response) => {
      clearTimeout(slow);
      response.on("error", () => {});
      resolve(response);
    },
  );
  const slow = setTimeout(
    () => request.destroy(Object.assign(new Error("No answer"), { code: "ETIMEDOUT" })),
    network.answerMs,
  );
  request.on("error", (error) => {
    clearTimeout(slow);
    reject(error);
  });
  request.end();
  return promise;
}

async function open(url: URL, network: Network, signal: AbortSignal): Promise<IncomingMessage> {
  let problem: unknown;
  for (const address of await publicAddresses(url, network, signal)) {
    try {
      return await get(url, address, network, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      problem = error;
    }
  }
  throw problem;
}

async function bodyOf(response: IncomingMessage): Promise<{ body: Uint8Array; cut: boolean }> {
  const encoding = (response.headers["content-encoding"] ?? "identity").trim().toLowerCase();
  const decoder = DECODERS[encoding]?.();
  if (!decoder && encoding !== "identity" && encoding)
    throw new PageProblem("This page is packed in a way read_page can't open. Read it in Chrome.");
  if (decoder) {
    response.on("error", (error) => decoder.destroy(error));
    response.on("aborted", () => decoder.destroy(new Error("The page stopped halfway")));
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of decoder ? response.pipe(decoder) : response) {
    const room = MAX_PAGE_BYTES - size;
    chunks.push(chunk.subarray(0, room));
    size += Math.min(chunk.length, room);
    if (chunk.length > room) return { body: Buffer.concat(chunks), cut: true };
  }
  return { body: Buffer.concat(chunks), cut: false };
}

async function follow(first: URL, network: Network, signal: AbortSignal): Promise<FetchedPage> {
  let url = first;
  for (let redirects = 0; ; redirects++) {
    checkAddress(url);
    const response = await open(url, network, signal);
    try {
      const status = response.statusCode ?? 0;
      const { location } = response.headers;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        if (redirects === MAX_REDIRECTS)
          throw new PageProblem("This address keeps sending read_page somewhere else. Open it in Chrome.");
        const next = URL.parse(location, url);
        if (!next) throw new PageProblem("This page sends visitors to an address that doesn't work.");
        next.hash = "";
        url = next;
        continue;
      }
      return {
        url,
        status,
        type: response.headers["content-type"] ?? "",
        botCheck: response.headers["cf-mitigated"] === "challenge",
        ...(status < 400 ? await bodyOf(response) : { body: new Uint8Array(), cut: false }),
      };
    } finally {
      response.destroy();
    }
  }
}

const badCertificate = (code: string) => /CERT|SELF_SIGNED|UNABLE_TO|ERR_TLS|ERR_SSL/.test(code);

export async function fetchPage(url: URL, network: Network, stopped: AbortSignal): Promise<FetchedPage> {
  const late = AbortSignal.timeout(network.totalMs);
  const signal = AbortSignal.any([stopped, late]);
  try {
    return await untilStopped(follow(url, network, signal), signal);
  } catch (error) {
    if (error instanceof PageProblem) throw error;
    if (stopped.aborted) throw new PageProblem("Stopped before the page was read.");
    const code = String((error as { code?: unknown }).code ?? "");
    if (late.aborted || code === "ETIMEDOUT")
      throw new PageProblem("This page took too long to answer. Try it in Chrome.");
    if (badCertificate(code))
      throw new PageProblem("This site's secure connection can't be trusted, so read_page didn't open it.");
    throw new PageProblem("The connection to this site failed. Try it in Chrome.");
  }
}
