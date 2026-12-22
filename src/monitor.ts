import type { LookupAddress } from "node:dns";
import { duration, isOpen, maintenanceState, type Incident, type Status } from "./model.js";
import type { NewIncident, NewUpdate } from "./store.js";

export const FAILS_TO_ALERT = 2;
export const TIMEOUT_MS = 10_000;
export const SLOW_MS = 3000;

export type MonitorState = "up" | "slow" | "down";

export type Monitor = Readonly<{
  component_id: number;
  url: string;
  keyword: string;
  slow_ms: number;
  open_incidents: boolean;
  paused: boolean;
  state: MonitorState;
  fails: number;
  since: Date;
  checked_at: Date | null;
  incident_id: number | null;
}>;

export type Check = Readonly<{ at: Date; ok: boolean; ms: number | null; error: string }>;

export type Probe = Readonly<{ status: number; ms: number; body: string } | { error: string; ms: number | null }>;

export type Outcome = Readonly<{ state: MonitorState; ms: number | null; error: string }>;

export const outcome = (p: Probe, m: Pick<Monitor, "keyword" | "slow_ms">): Outcome => {
  if ("error" in p) return { state: "down", ms: p.ms, error: p.error };
  if (p.status < 200 || p.status > 299) return { state: "down", ms: p.ms, error: `HTTP ${p.status}` };
  if (m.keyword && !p.body.includes(m.keyword)) return { state: "down", ms: p.ms, error: `"${m.keyword}" not found` };
  return { state: p.ms > m.slow_ms ? "slow" : "up", ms: p.ms, error: "" };
};

const componentStatus: Readonly<Record<MonitorState, Status>> = { up: "operational", slow: "degraded", down: "major" };

export type Effects = Readonly<{
  monitor: Pick<Monitor, "state" | "fails" | "since" | "checked_at" | "incident_id">;
  status: Status | null;
  open: Readonly<{ title: string; body: string }> | null;
  resolve: Readonly<{ incident_id: number; body: string }> | null;
}>;

export type Context = Readonly<{
  name: string;
  now: Date;
  inMaintenance: boolean;
  coveredByIncident: boolean;
  ownIncidentOpen: boolean;
}>;

export const next = (m: Monitor, o: Outcome, ctx: Context): Effects => {
  const fails = o.state === "down" ? m.fails + 1 : 0;
  const seen: MonitorState = o.state === "down" && fails < FAILS_TO_ALERT ? m.state : o.state;
  const base = { fails, checked_at: ctx.now, incident_id: m.incident_id };
  if (ctx.inMaintenance || seen === m.state) return { monitor: { ...base, state: m.state, since: m.since }, status: null, open: null, resolve: null };

  const monitor = { ...base, state: seen, since: ctx.now };
  const status = componentStatus[seen];
  if (seen === "down") {
    const open = m.open_incidents && !ctx.coveredByIncident && !ctx.ownIncidentOpen
      ? { title: `${ctx.name} is down`, body: `Our checks can't reach ${ctx.name} (${o.error}). We're looking into it.` }
      : null;
    return { monitor, status, open, resolve: null };
  }
  const recovered = m.state === "down";
  const resolve = recovered && ctx.ownIncidentOpen && m.incident_id
    ? { incident_id: m.incident_id, body: `${ctx.name} is back up. It was down for ${duration(ctx.now.getTime() - m.since.getTime())}.` }
    : null;
  return { monitor: { ...monitor, incident_id: resolve ? null : m.incident_id }, status, open: null, resolve };
};

export type MonitorInput = Readonly<{ url: string; keyword: string; slow_ms: number; open_incidents: boolean; paused: boolean }>;

export const DEMO_HOSTS: readonly string[] = ["example.com", "example.org"];

export const byScheme = <T>(u: URL, secure: T, plain: T) => (u.protocol === "https:" ? secure : plain);

export const isWeb = (u: URL) => u.protocol === "https:" || u.protocol === "http:";

const parsedUrl = (raw: string): URL | undefined => {
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
};

export const headerText = (value: unknown) => (typeof value === "string" ? value : null);

export const redirectTarget = (res: Readonly<{ status: number; location: string | null }>, from: URL, hopsLeft: number) =>
  res.status >= 300 && res.status < 400 && res.location && hopsLeft > 0 ? new URL(res.location, from) : undefined;

export const failureReason = (err: unknown) => {
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string } };
  const code = e.code ?? e.cause?.code ?? "";
  if (e.name === "TimeoutError" || e.name === "AbortError") return `No answer in ${TIMEOUT_MS / 1000} seconds`;
  if (code === "ENOTFOUND") return "Address not found";
  if (code === "ECONNREFUSED") return "Connection refused";
  if (code.startsWith("CERT") || code.includes("TLS") || code === "DEPTH_ZERO_SELF_SIGNED_CERT" || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE") return "Certificate problem";
  return (e.message ?? String(err)).slice(0, 200);
};

export const monitorFrom = (b: Readonly<Record<string, unknown>>, onlyHosts?: readonly string[]): { ok: true; value: MonitorInput } | { ok: false; error: string } => {
  const raw = typeof b.url === "string" ? b.url.trim() : "";
  const u = parsedUrl(raw);
  if (!u) return { ok: false, error: "Enter the address to check, starting with https://." };
  if (!isWeb(u)) return { ok: false, error: "Enter the address to check, starting with https://." };
  if (u.username || u.password) return { ok: false, error: "Leave the user name and password out of the address." };
  if (!publicHost(u.hostname)) return { ok: false, error: "That address is not on the public internet." };
  if (onlyHosts && !onlyHosts.includes(u.host)) return { ok: false, error: `The demo checks ${onlyHosts.join(" and ")} only.` };
  const slow = Number(b.slow_ms);
  return {
    ok: true,
    value: {
      url: u.toString().slice(0, 500),
      keyword: typeof b.keyword === "string" ? b.keyword.trim().slice(0, 100) : "",
      slow_ms: Number.isFinite(slow) && slow >= 100 ? Math.min(30_000, Math.round(slow)) : SLOW_MS,
      open_incidents: b.open_incidents === "on",
      paused: b.paused === "on",
    },
  };
};

export const publicHost = (host: string): boolean => {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal") || h.endsWith(".local")) return false;
  if (/^[\d.]+$/.test(h) || h.includes(":")) return publicAddress(h);
  return h.includes(".");
};

export const publicAddress = (ip: string): boolean => {
  const a = ip.toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a.replace(/^::ffff:/, ""));
  if (v4) {
    const [p, q] = [Number(v4[1]), Number(v4[2])];
    return !(
      p === 0 || p === 10 || p === 127 || p >= 224 ||
      (p === 100 && q >= 64 && q <= 127) ||
      (p === 169 && q === 254) ||
      (p === 172 && q >= 16 && q <= 31) ||
      (p === 192 && q === 168) ||
      (p === 192 && q === 0) ||
      (p === 198 && (q === 18 || q === 19))
    );
  }
  if (!a.includes(":")) return false;
  return !(a === "::" || a === "::1" || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || a.startsWith("ff") || a.startsWith("64:ff9b:") || a.startsWith("::ffff:"));
};

export const monitorLabel: Readonly<Record<MonitorState, string>> = { up: "Up", slow: "Slow", down: "Down" };

export const checksUptime = (cs: readonly Pick<Check, "ok">[]): number | null =>
  cs.length ? Math.floor((cs.filter((c) => c.ok).length / cs.length) * 10_000) / 100 : null;

export const averageMs = (cs: readonly Pick<Check, "ms" | "ok">[]): number | null => {
  const ms = cs.filter((c) => c.ok && c.ms !== null).map((c) => c.ms as number);
  return ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null;
};

export const stillWatching = (fresh: Monitor | undefined, checked: Pick<Monitor, "url">): Monitor | undefined => (fresh && fresh.url === checked.url ? fresh : undefined);

export const contextFor = (m: Monitor, incidents: readonly Incident[], name: string | undefined, now: Date): Context => {
  const about = (i: Incident) => i.component_ids.includes(m.component_id);
  return {
    name: name ?? "This component",
    now,
    inMaintenance: incidents.some((i) => about(i) && i.kind === "maintenance" && maintenanceState(i, now) === "in_progress"),
    coveredByIncident: incidents.some((i) => about(i) && i.kind === "incident" && i.id !== m.incident_id && isOpen(i, now)),
    ownIncidentOpen: incidents.some((i) => i.id === m.incident_id && isOpen(i, now)),
  };
};

export const statusesFrom = (componentId: number, fx: Effects): ReadonlyMap<number, Status> => new Map(fx.status ? [[componentId, fx.status] as const] : []);

export const incidentToOpen = (componentId: number, fx: Effects): NewIncident | undefined =>
  fx.open
    ? { kind: "incident", title: fx.open.title, impact: "major", state: "investigating", starts_at: null, ends_at: null, component_ids: [componentId], statuses: statusesFrom(componentId, fx), body: fx.open.body, notify: true, author: "Monitor" }
    : undefined;

export const updateToResolve = (componentId: number, fx: Effects, incidents: readonly Incident[]): NewUpdate | undefined =>
  fx.resolve
    ? {
        incident_id: fx.resolve.incident_id,
        state: "resolved",
        impact: incidents.find((i) => i.id === fx.resolve?.incident_id)?.impact ?? "major",
        body: fx.resolve.body,
        notify: true,
        author: "Monitor",
        statuses: statusesFrom(componentId, fx),
        closes: true,
      }
    : undefined;

export const announceable = (updates: readonly (number | null | undefined)[]) => updates.filter((x): x is number => typeof x === "number");

export const isUp = (o: Outcome) => o.state !== "down";

export const dueMonitors = (all: readonly Monitor[], only: number | undefined) => all.filter((m) => (only === undefined ? !m.paused : m.component_id === only));

export const failures = (checked: readonly Monitor[], results: readonly PromiseSettledResult<unknown>[]) =>
  results.flatMap((r, k) => (r.status === "rejected" ? [{ component_id: checked[k].component_id, err: String(r.reason) }] : []));

export const checkPlan = (p: Probe, row: Monitor | undefined, checked: Monitor, incidents: readonly Incident[], names: ReadonlyMap<number, string>, now: Date) => {
  const fresh = stillWatching(row, checked);
  if (!fresh) return undefined;
  const o = outcome(p, fresh);
  const id = fresh.component_id;
  const fx = next(fresh, o, contextFor(fresh, incidents, names.get(id), now));
  const open = incidentToOpen(id, fx);
  const resolve = updateToResolve(id, fx, incidents);
  return {
    id,
    check: { ok: isUp(o), ms: o.ms, error: o.error },
    open,
    resolve,
    statuses: open || resolve ? new Map<number, Status>() : statusesFrom(id, fx),
    monitor: fx.monitor,
    changed: fx.status ? { component_id: id, state: fx.monitor.state, error: o.error } : undefined,
  };
};

export const bareHost = (u: URL) => u.hostname.replace(/^\[|\]$/g, "");

export const privateLiteral = (ipVersion: number, host: string) => ipVersion > 0 && !publicAddress(host);

type LookupReply = Readonly<{ blocked: true }> | Readonly<{ blocked: false; args: [address: string | LookupAddress[], family?: number] }>;

export const lookupReply = (addrs: readonly LookupAddress[], all: boolean | undefined): LookupReply => {
  const allPublic = addrs.length > 0 && addrs.every((a) => publicAddress(a.address));
  if (!allPublic) return { blocked: true };
  return { blocked: false, args: all ? [[...addrs]] : [addrs[0].address, addrs[0].family] };
};
