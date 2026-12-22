import { createHash } from "node:crypto";

export const STATUSES = ["operational", "degraded", "partial", "major"] as const;
export type Status = (typeof STATUSES)[number];
export type Shown = Status | "maintenance";

export const statusLabel: Readonly<Record<Shown, string>> = {
  operational: "Operational",
  degraded: "Degraded performance",
  partial: "Partial outage",
  major: "Major outage",
  maintenance: "Under maintenance",
};

export const bannerLabel: Readonly<Record<Shown, string>> = {
  operational: "All systems operational",
  degraded: "Degraded performance",
  partial: "Partial outage",
  major: "Major outage",
  maintenance: "Under maintenance",
};

const rank: Readonly<Record<Shown, number>> = { operational: 0, maintenance: 1, degraded: 2, partial: 3, major: 4 };

export const isStatus = (v: unknown): v is Status => typeof v === "string" && (STATUSES as readonly string[]).includes(v);

export const worst = <T extends Shown>(xs: readonly T[], fallback: T): T => xs.reduce((a, b) => (rank[b] > rank[a] ? b : a), fallback);

export const INCIDENT_STATES = ["investigating", "identified", "monitoring", "resolved"] as const;
export const MAINTENANCE_STATES = ["scheduled", "in_progress", "completed"] as const;
export type IncidentState = (typeof INCIDENT_STATES)[number];
export type MaintenanceState = (typeof MAINTENANCE_STATES)[number];
export type State = IncidentState | MaintenanceState;
export type Kind = "incident" | "maintenance";

export const stateLabel: Readonly<Record<State, string>> = {
  investigating: "Investigating",
  identified: "Identified",
  monitoring: "Monitoring",
  resolved: "Resolved",
  scheduled: "Scheduled",
  in_progress: "In progress",
  completed: "Completed",
};

export const statesFor = (kind: Kind): readonly State[] => (kind === "incident" ? INCIDENT_STATES : MAINTENANCE_STATES);
export const isStateFor = (kind: Kind, v: unknown): v is State => typeof v === "string" && (statesFor(kind) as readonly string[]).includes(v);

export type Incident = Readonly<{
  id: number;
  kind: Kind;
  title: string;
  impact: Status;
  state: State;
  starts_at: Date | null;
  ends_at: Date | null;
  resolved_at: Date | null;
  created_at: Date;
  component_ids: readonly number[];
}>;

export type Update = Readonly<{ id: number; incident_id: number; state: State; body: string; at: Date; author: string }>;

export const maintenanceState = (m: Pick<Incident, "starts_at" | "ends_at" | "resolved_at">, now: Date): MaintenanceState =>
  m.resolved_at && m.resolved_at <= now
    ? "completed"
    : m.starts_at && now < m.starts_at
      ? "scheduled"
      : m.ends_at && now >= m.ends_at
        ? "completed"
        : "in_progress";

export const currentState = (i: Incident, now: Date): State => (i.kind === "maintenance" ? maintenanceState(i, now) : i.state);

export const isOpen = (i: Incident, now: Date) => {
  const s = currentState(i, now);
  return s !== "resolved" && s !== "completed";
};

export const isActive = (i: Incident, now: Date) => isOpen(i, now) && currentState(i, now) !== "scheduled";

export const endedAt = (i: Incident, now: Date): Date | null =>
  isOpen(i, now) ? null : i.kind === "maintenance" ? (i.resolved_at && (!i.ends_at || i.resolved_at < i.ends_at) ? i.resolved_at : i.ends_at) : i.resolved_at;

export const nextImpact = (current: Status, set: readonly Status[]): Status => worst(set, current);

export type Component = Readonly<{
  id: number;
  group_id: number | null;
  name: string;
  description: string;
  position: number;
  status: Status;
  created_at: Date;
}>;

export type Group = Readonly<{ id: number; name: string; position: number }>;

export const shownStatus = (c: Component, incidents: readonly Incident[], now: Date): Shown =>
  c.status === "operational" && incidents.some((i) => i.kind === "maintenance" && i.component_ids.includes(c.id) && maintenanceState(i, now) === "in_progress")
    ? "maintenance"
    : c.status;

export const overall = (shown: readonly Shown[]): Shown => worst(shown, "operational");

export type Section = Readonly<{ group: Group | null; components: readonly Component[] }>;

export const sections = (groups: readonly Group[], components: readonly Component[]): readonly Section[] => {
  const byPos = <T extends { position: number; id: number }>(xs: readonly T[]) => xs.toSorted((a, b) => a.position - b.position || a.id - b.id);
  const loose = byPos(components.filter((c) => c.group_id === null || !groups.some((g) => g.id === c.group_id)));
  return [
    ...loose.map((c) => ({ group: null, components: [c] })),
    ...byPos(groups)
      .map((g) => ({ group: g, components: byPos(components.filter((c) => c.group_id === g.id)) }))
      .filter((s) => s.components.length > 0),
  ];
};

export const sectionStatus = (s: Section, shown: (c: Component) => Shown): Shown => overall(s.components.map(shown));

export const localDate = (d: Date, tz: string): string => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}`;
};

const offsetAt = (d: Date, tz: string): number => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(d.getTime() / 1000) * 1000;
};

export const zonedTime = (date: string, time: string, tz: string): Date => {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const first = guess - offsetAt(new Date(guess), tz);
  return new Date(guess - offsetAt(new Date(first), tz));
};

export const addDays = (date: string, n: number): string => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

export const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz.length > 0;
  } catch {
    return false;
  }
};

export type Change = Readonly<{ status: Status; at: Date }>;

const downWeight: Readonly<Record<Status, number>> = { operational: 0, degraded: 0, partial: 0.3, major: 1 };

type Span = Readonly<{ status: Status; from: number; to: number }>;

const spans = (created: Date, changes: readonly Change[], now: Date): readonly Span[] => {
  const points = [{ status: "operational" as Status, at: created }, ...changes.filter((c) => c.at >= created).toSorted((a, b) => a.at.getTime() - b.at.getTime())];
  return points.map((p, i) => ({ status: p.status, from: p.at.getTime(), to: i + 1 < points.length ? points[i + 1].at.getTime() : now.getTime() })).filter((s) => s.to > s.from);
};

export type Day = Readonly<{
  date: string;
  uptime: number | null;
  worst: Status | null;
  incidents: readonly Readonly<{ id: number; title: string; impact: Status }>[];
}>;

export const uptimeDays = (
  c: Pick<Component, "id" | "created_at">,
  changes: readonly Change[],
  incidents: readonly Incident[],
  now: Date,
  tz: string,
  days: number,
): readonly Day[] => {
  const all = spans(c.created_at, changes, now);
  const today = localDate(now, tz);
  const mine = incidents.filter((i) => i.kind === "incident" && i.component_ids.includes(c.id));
  return Array.from({ length: days }, (_, k) => addDays(today, k - days + 1)).map((date) => {
    const from = zonedTime(date, "00:00", tz).getTime();
    const to = Math.min(zonedTime(addDays(date, 1), "00:00", tz).getTime(), now.getTime());
    const inDay = all.map((s) => ({ status: s.status, ms: Math.max(0, Math.min(s.to, to) - Math.max(s.from, from)) })).filter((s) => s.ms > 0);
    const total = inDay.reduce((a, s) => a + s.ms, 0);
    const down = inDay.reduce((a, s) => a + s.ms * downWeight[s.status], 0);
    const touched = mine.filter((i) => i.created_at.getTime() < to && (i.resolved_at?.getTime() ?? Infinity) >= from);
    return {
      date,
      uptime: total > 0 ? 1 - down / total : null,
      worst: total > 0 ? worst(inDay.map((s) => s.status), "operational") : null,
      incidents: touched.map((i) => ({ id: i.id, title: i.title, impact: i.impact })),
    };
  });
};

export const uptimePercent = (ds: readonly Day[]): number | null => {
  const known = ds.filter((d) => d.uptime !== null);
  return known.length === 0 ? null : Math.floor((known.reduce((a, d) => a + (d.uptime ?? 0), 0) / known.length) * 10000) / 100;
};

const indicators = { operational: "none", degraded: "minor", partial: "major", major: "critical", maintenance: "maintenance" } as const;
export const indicator = (s: Shown) => indicators[s];

export const statuspageComponentStatus = (s: Shown) =>
  ({ operational: "operational", degraded: "degraded_performance", partial: "partial_outage", major: "major_outage", maintenance: "under_maintenance" })[s];

export const statuspageImpact = (s: Status) => ({ operational: "none", degraded: "minor", partial: "major", major: "critical" })[s];

export const keyFrom = (header: (name: string) => string | undefined, token?: string): string => {
  const auth = (header("authorization") ?? "").trim();
  const bearer = /^bearer\s+(.+)$/i.exec(auth)?.[1];
  const basic = /^basic\s+(.+)$/i.exec(auth)?.[1];
  const user = basic ? Buffer.from(basic.trim(), "base64").toString("utf8").split(":")[0] : undefined;
  return (bearer ?? user ?? header("x-api-key") ?? token ?? "").trim();
};

export const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

export const cleanEmail = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s.length <= 254 && /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/.test(s) ? s : null;
};

export const cleanUrl = (v: unknown): string => {
  const s = typeof v === "string" ? v.trim().slice(0, 500) : "";
  if (!s) return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
};

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

export const move = (ids: readonly number[], id: number, dir: -1 | 1): readonly number[] => {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  return ids.map((x, k) => (k === i ? ids[j] : k === j ? ids[i] : x));
};

export const formatTime = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).format(d).replace(/\s?([ap])\.?m\.?/i, (_, x: string) => ` ${x.toLowerCase()}m`);

export const formatDay = (d: Date, tz: string, withYear = false) =>
  new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}) }).format(d).replace(",", "");

export const zoneName = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? tz;

export const formatWhen = (d: Date, tz: string, now: Date) =>
  `${localDate(d, tz) === localDate(now, tz) ? "Today" : formatDay(d, tz, localDate(d, tz).slice(0, 4) !== localDate(now, tz).slice(0, 4))}, ${formatTime(d, tz)} ${zoneName(d, tz)}`;

export const duration = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (m < 60) return plural(m, "minute");
  if (m < 48 * 60) return m % 60 ? `${plural(Math.floor(m / 60), "hour")} ${plural(m % 60, "minute")}` : plural(m / 60, "hour");
  return plural(Math.round(m / 1440), "day");
};
