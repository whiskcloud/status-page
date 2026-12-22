//purity:shell
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { isIP } from "node:net";
import {
  bareHost,
  byScheme,
  failureReason,
  headerText,
  isWeb,
  lookupReply,
  privateLiteral,
  redirectTarget,
  TIMEOUT_MS,
  type Probe,
} from "./monitor.js";

const MAX_BODY = 1_000_000;
const MAX_REDIRECTS = 5;

const notPublic = () => new Error("Address is not public");

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

const publicLookup = (hostname: string, options: { all?: boolean }, cb: LookupCallback) =>
  dnsLookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
    if (err) return cb(err, []);
    const reply = lookupReply(addrs, options.all);
    if (reply.blocked) return cb(notPublic(), []);
    return cb(null, ...reply.args);
  });

type Answer = Readonly<{ status: number; location: string | null; body: string }>;

const get = (u: URL, readBody: boolean, signal: AbortSignal): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const host = bareHost(u);
    const blocked = privateLiteral(isIP(host), host);
    if (blocked) return reject(notPublic());
    const send = byScheme(u, httpsGet, httpGet);
    const req = send(u, { signal, lookup: publicLookup, headers: { "user-agent": "Whisk status monitor", accept: "*/*" } }, (res) => {
      const status = res.statusCode ?? 0;
      const location = headerText(res.headers.location);
      if (!readBody) {
        res.destroy();
        return resolve({ status, location, body: "" });
      }
      res.setEncoding("utf8");
      const chunks: string[] = [];
      let size = 0;
      res.on("data", (chunk: string) => {
        chunks.push(chunk);
        size += chunk.length;
        if (size >= MAX_BODY) res.destroy();
      });
      res.on("close", () => resolve({ status, location, body: chunks.join("").slice(0, MAX_BODY) }));
      res.on("error", reject);
    });
    req.on("error", reject);
  });

const follow = async (u: URL, hop: number, readBody: boolean, signal: AbortSignal): Promise<Answer> => {
  const web = isWeb(u);
  if (!web) throw new Error("Redirected away from the web");
  const res = await get(u, readBody, signal);
  const to = redirectTarget(res, u, MAX_REDIRECTS - hop);
  return to ? follow(to, hop + 1, readBody, signal) : res;
};

export const probe = async (url: string, keyword: string): Promise<Probe> => {
  const started = performance.now();
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const res = await follow(new URL(url), 0, Boolean(keyword), signal);
    return { status: res.status, ms: Math.round(performance.now() - started), body: res.body };
  } catch (err) {
    return { error: failureReason(err), ms: null };
  }
};
