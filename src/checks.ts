//purity:shell
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { isIP } from "node:net";
import { inBatches } from "./batches.js";
import type { Incident } from "./model.js";
import {
  announceable,
  byScheme,
  contextFor,
  failureReason,
  headerText,
  incidentToOpen,
  dueMonitors,
  failures,
  isUp,
  isWeb,
  next,
  outcome,
  publicAddress,
  redirectTarget,
  statusesFrom,
  stillWatching,
  TIMEOUT_MS,
  updateToResolve,
  type Monitor,
  type Probe,
} from "./monitor.js";
import { announce } from "./notify.js";
import * as store from "./store.js";
import { log } from "./whisk.js";

const MAX_BODY = 1_000_000;
const MAX_REDIRECTS = 5;
const AT_ONCE = 8;

const notPublic = () => new Error("Address is not public");

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

const publicLookup = (hostname: string, options: { all?: boolean }, cb: LookupCallback) =>
  dnsLookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
    if (err) return cb(err, []);
    const allPublic = addrs.length && addrs.every((a) => publicAddress(a.address));
    if (!allPublic) return cb(notPublic(), []);
    return options.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
  });

type Answer = Readonly<{ status: number; location: string | null; body: string }>;

const get = (u: URL, readBody: boolean, signal: AbortSignal): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const host = u.hostname.replace(/^\[|\]$/g, "");
    const privateLiteral = isIP(host) && !publicAddress(host);
    if (privateLiteral) return reject(notPublic());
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

const check = async (m: Monitor, names: ReadonlyMap<number, string>, incidents: readonly Incident[]) => {
  const p = await probe(m.url, m.keyword);
  const now = new Date();
  const announced = await store.sql.begin(async (tx) => {
    const [row] = await tx<Monitor[]>`select component_id, url, keyword, slow_ms, open_incidents, paused, state, fails, since, checked_at, incident_id
      from monitors where component_id = ${m.component_id} for update`;
    const fresh = stillWatching(row, m);
    if (!fresh) return [];
    const o = outcome(p, fresh);
    const id = fresh.component_id;
    const fx = next(fresh, o, contextFor(fresh, incidents, names.get(id), now));
    await tx`insert into checks (component_id, at, ok, ms, error) values (${id}, ${now}, ${isUp(o)}, ${o.ms}, ${o.error})`;
    const toOpen = incidentToOpen(id, fx);
    const opened = toOpen ? await store.insertIncident(tx, toOpen) : null;
    const toResolve = updateToResolve(id, fx, incidents);
    const resolvedUpdate = toResolve ? await store.insertUpdate(tx, toResolve) : null;
    const untouched = !opened && !resolvedUpdate;
    if (untouched) await store.setStatuses(tx, statusesFrom(id, fx));
    await tx`update monitors set state = ${fx.monitor.state}, fails = ${fx.monitor.fails}, since = ${fx.monitor.since}, checked_at = ${fx.monitor.checked_at},
      incident_id = ${opened ? opened.id : fx.monitor.incident_id} where component_id = ${id}`;
    if (fx.status) log.info({ component_id: id, state: fx.monitor.state, error: o.error }, "monitor changed its mind");
    return announceable([opened?.update_id, resolvedUpdate]);
  });
  for (const u of announced) await announce(u);
};

export const runChecks = async (only?: number) => {
  const [all, comps, incidents] = await Promise.all([store.monitors(), store.components(), store.incidentsSince(new Date())]);
  const due = dueMonitors(all, only);
  const names = new Map(comps.map((c) => [c.id, c.name]));
  for (const batch of inBatches(due, AT_ONCE)) {
    const results = await Promise.allSettled(batch.map((m) => check(m, names, incidents)));
    failures(batch, results).forEach((f) => log.error(f, "monitor check failed"));
  }
  return due.length;
};
