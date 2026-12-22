//purity:shell
import { randomBytes } from "node:crypto";
import { sql, type Tx } from "./db.js";
import type { Check, Monitor, MonitorInput } from "./monitor.js";
import { grouped, incidentComponentRows, resolvedAt, sentAt, totalsByUpdate } from "./rows.js";
import { hashKey, type Change, type Component, type Group, type Incident, type Kind, type State, type Status, type Update } from "./model.js";

export { sql };

export type Settings = Readonly<{
  name: string;
  logo_upload: string | null;
  accent: string;
  website_url: string;
  support_url: string;
  time_zone: string;
  email_from: string;
}>;

export const settings = async (): Promise<Settings> => {
  const [s] = await sql<Settings[]>`select name, logo_upload, accent, website_url, support_url, time_zone, email_from from settings where id = 1`;
  return s;
};

export const saveSettings = async (s: Partial<Settings>) => {
  const cols = Object.keys(s) as (keyof Settings)[];
  if (cols.length) await sql`update settings set ${sql(s as Record<string, string | null>, ...cols)}, updated_at = now() where id = 1`;
};

export const groups = () => sql<Group[]>`select id, name, position from component_groups order by position, id`;

export const components = () =>
  sql<Component[]>`select id, group_id, name, description, position, status, created_at from components order by position, id`;

export const componentById = async (id: number) => (await sql<Component[]>`select id, group_id, name, description, position, status, created_at from components where id = ${id}`)[0];

export const addGroup = async (name: string) =>
  (await sql<{ id: number }[]>`insert into component_groups (name, position) values (${name}, (select coalesce(max(position), 0) + 1 from component_groups)) returning id`)[0].id;

export const renameGroup = (id: number, name: string) => sql`update component_groups set name = ${name} where id = ${id}`;
export const deleteGroup = (id: number) => sql`delete from component_groups where id = ${id}`;

export const addComponent = async (c: { name: string; description: string; group_id: number | null }) =>
  (
    await sql<{ id: number }[]>`insert into components (name, description, group_id, position)
      values (${c.name}, ${c.description}, ${c.group_id}, (select coalesce(max(position), 0) + 1 from components)) returning id`
  )[0].id;

export const editComponent = (id: number, c: { name: string; description: string; group_id: number | null }) =>
  sql`update components set name = ${c.name}, description = ${c.description}, group_id = ${c.group_id} where id = ${id}`;

export const deleteComponent = (id: number) => sql`delete from components where id = ${id}`;

export const reorder = (table: "components" | "component_groups", ids: readonly number[]) =>
  sql.begin((tx) => ids.map((id, i) => tx`update ${tx(table)} set position = ${i + 1} where id = ${id}`));

export const setStatuses = async (q: Tx, changes: ReadonlyMap<number, Status>) => {
  for (const [id, status] of changes) {
    const done = await q`update components set status = ${status} where id = ${id} and status <> ${status} returning id`;
    if (done.length) await q`insert into status_changes (component_id, status) values (${id}, ${status})`;
  }
};

export const changesSince = async (from: Date): Promise<ReadonlyMap<number, readonly Change[]>> => {
  const rows = await sql<(Change & { component_id: number })[]>`
    select component_id, status, at from status_changes where at >= ${from}
    union all
    select distinct on (component_id) component_id, status, at from status_changes where at < ${from} order by component_id, at desc`;
  return grouped(rows, (r) => r.component_id, (r): Change => ({ status: r.status, at: r.at }));
};

const incidentCols = sql`i.id, i.kind, i.title, i.impact, i.state, i.starts_at, i.ends_at, i.resolved_at, i.created_at,
  coalesce((select array_agg(component_id order by component_id) from incident_components where incident_id = i.id), '{}') as component_ids`;

export const incidentsSince = (since: Date) =>
  sql<Incident[]>`select ${incidentCols} from incidents i
    where i.created_at >= ${since} or i.resolved_at is null or i.resolved_at >= ${since} or i.ends_at >= ${since}
    order by coalesce(i.starts_at, i.created_at) desc, i.id desc`;

export const incidentsBetween = (from: Date, to: Date) =>
  sql<Incident[]>`select ${incidentCols} from incidents i
    where coalesce(i.starts_at, i.created_at) >= ${from} and coalesce(i.starts_at, i.created_at) < ${to}
    order by coalesce(i.starts_at, i.created_at) desc, i.id desc`;

export const firstIncidentAt = async () => (await sql<{ at: Date | null }[]>`select min(coalesce(starts_at, created_at)) as at from incidents`)[0].at;

export const incidentPage = (limit: number, offset: number) =>
  sql<Incident[]>`select ${incidentCols} from incidents i order by coalesce(i.starts_at, i.created_at) desc, i.id desc limit ${limit} offset ${offset}`;

export const incidentById = async (id: number) => (await sql<Incident[]>`select ${incidentCols} from incidents i where i.id = ${id}`)[0];

export const updatesFor = async (ids: readonly number[]): Promise<ReadonlyMap<number, readonly Update[]>> => {
  if (!ids.length) return new Map();
  const rows = await sql<Update[]>`select id, incident_id, state, body, at, author from incident_updates where incident_id in ${sql(ids)} order by at desc, id desc`;
  return grouped(rows, (u) => u.incident_id, (u) => u);
};

export const updateById = async (id: number) =>
  (await sql<(Update & { notify: boolean })[]>`select id, incident_id, state, body, at, author, notify from incident_updates where id = ${id}`)[0];

export type NewIncident = Readonly<{
  kind: Kind;
  title: string;
  impact: Status;
  state: State;
  starts_at: Date | null;
  ends_at: Date | null;
  component_ids: readonly number[];
  statuses: ReadonlyMap<number, Status>;
  body: string;
  notify: boolean;
  author: string;
}>;

export const createIncident = (n: NewIncident) => sql.begin((tx) => insertIncident(tx, n));

export const insertIncident = async (tx: Tx, n: NewIncident) => {
  const [i] = await tx<{ id: number }[]>`insert into incidents (kind, title, impact, state, starts_at, ends_at, resolved_at, created_by)
    values (${n.kind}, ${n.title}, ${n.impact}, ${n.state}, ${n.starts_at}, ${n.ends_at}, ${resolvedAt(n.state, new Date())}, ${n.author}) returning id`;
  if (n.component_ids.length) await tx`insert into incident_components ${tx(incidentComponentRows(i.id, n.component_ids))}`;
  const [u] = await tx<{ id: number }[]>`insert into incident_updates (incident_id, state, body, notify, author) values (${i.id}, ${n.state}, ${n.body}, ${n.notify}, ${n.author}) returning id`;
  await setStatuses(tx, n.statuses);
  return { id: i.id, update_id: u.id };
};

export type NewUpdate = Readonly<{
  incident_id: number;
  state: State;
  impact: Status;
  body: string;
  notify: boolean;
  author: string;
  statuses: ReadonlyMap<number, Status>;
  closes: boolean;
}>;

export const addUpdate = (n: NewUpdate) => sql.begin((tx) => insertUpdate(tx, n));

export const insertUpdate = async (tx: Tx, n: NewUpdate) => {
  await tx`update incidents set state = ${n.state}, impact = ${n.impact},
    resolved_at = case when ${n.closes} then coalesce(resolved_at, now()) else null end where id = ${n.incident_id}`;
  const [u] = await tx<{ id: number }[]>`insert into incident_updates (incident_id, state, body, notify, author) values (${n.incident_id}, ${n.state}, ${n.body}, ${n.notify}, ${n.author}) returning id`;
  await setStatuses(tx, n.statuses);
  return u.id;
};

export const editIncident = (id: number, e: { title: string; component_ids: readonly number[]; starts_at: Date | null; ends_at: Date | null }) =>
  sql.begin(async (tx) => {
    await tx`update incidents set title = ${e.title}, starts_at = ${e.starts_at}, ends_at = ${e.ends_at} where id = ${id}`;
    await tx`delete from incident_components where incident_id = ${id}`;
    if (e.component_ids.length) await tx`insert into incident_components ${tx(incidentComponentRows(id, e.component_ids))}`;
  });

export const deleteIncident = (id: number) => sql`delete from incidents where id = ${id}`;
export const editUpdateBody = (id: number, body: string) => sql`update incident_updates set body = ${body} where id = ${id}`;

export type Subscriber = Readonly<{ id: number; email: string; token: string; confirmed_at: Date | null; created_at: Date }>;

export const subscribe = async (email: string): Promise<Subscriber> => {
  const token = randomBytes(24).toString("base64url");
  const [s] = await sql<Subscriber[]>`insert into subscribers (email, token) values (${email}, ${token})
    on conflict (lower(email)) do update set email = subscribers.email returning id, email, token, confirmed_at, created_at`;
  return s;
};

export const subscriberByToken = async (token: string) =>
  (await sql<Subscriber[]>`select id, email, token, confirmed_at, created_at from subscribers where token = ${token}`)[0];

export const confirmSubscriber = (id: number) => sql`update subscribers set confirmed_at = coalesce(confirmed_at, now()) where id = ${id}`;
export const removeSubscriber = (id: number) => sql`delete from subscribers where id = ${id}`;

export const subscriberList = (limit: number, offset: number) =>
  sql<Subscriber[]>`select id, email, token, confirmed_at, created_at from subscribers order by created_at desc, id desc limit ${limit} offset ${offset}`;

export const subscriberCounts = async () =>
  (await sql<{ confirmed: number; waiting: number }[]>`select count(*) filter (where confirmed_at is not null)::int as confirmed, count(*) filter (where confirmed_at is null)::int as waiting from subscribers`)[0];

export const allConfirmed = () => sql<{ email: string; confirmed_at: Date }[]>`select email, confirmed_at from subscribers where confirmed_at is not null order by created_at`;

export const dropUnconfirmed = async (olderThan: Date) => {
  const old = await sql<{ id: number }[]>`select id from subscribers where confirmed_at is null and created_at < ${olderThan}`;
  if (old.length) await sql`delete from subscribers where id in ${sql(old.map((o) => o.id))}`;
  return old.length;
};

export type EmailRow = Readonly<{ id: number; kind: string; update_id: number | null; subscriber_id: number | null; to_email: string; subject: string; status: string; error: string }>;

export const queueUpdateEmails = async (updateId: number, subject: string) =>
  (
    await sql`insert into emails (kind, update_id, subscriber_id, to_email, subject)
      select 'update', ${updateId}, id, email, ${subject} from subscribers where confirmed_at is not null
      on conflict (update_id, subscriber_id) where update_id is not null do nothing`
  ).count;

export const pendingEmails = (updateId: number, limit: number) =>
  sql<(EmailRow & { token: string | null })[]>`select e.id, e.kind, e.update_id, e.subscriber_id, e.to_email, e.subject, e.status, e.error, s.token
    from emails e left join subscribers s on s.id = e.subscriber_id
    where e.update_id = ${updateId} and e.status = 'pending' order by e.id limit ${limit}`;

export const recordEmail = async (e: { kind: string; to_email: string; subject: string; status: string; error?: string }) =>
  (await sql<{ id: number }[]>`insert into emails (kind, to_email, subject, status, error, sent_at)
    values (${e.kind}, ${e.to_email}, ${e.subject}, ${e.status}, ${e.error ?? ""}, ${sentAt(e.status, new Date())}) returning id`)[0].id;

export const markEmail = (id: number, status: string, error = "") =>
  sql`update emails set status = ${status}, error = ${error}, sent_at = case when ${status} = 'sent' then now() else sent_at end where id = ${id}`;

export const emailTotals = async (updateIds: readonly number[]): Promise<ReadonlyMap<number, Readonly<Record<string, number>>>> => {
  if (!updateIds.length) return new Map();
  const rows = await sql<{ update_id: number; status: string; n: number }[]>`select update_id, status, count(*)::int as n from emails where update_id in ${sql(updateIds)} group by 1, 2`;
  return totalsByUpdate(rows);
};

export const recentEmails = (limit: number) =>
  sql<(EmailRow & { created_at: Date })[]>`select id, kind, update_id, subscriber_id, to_email, subject, status, error, created_at from emails order by id desc limit ${limit}`;

export type ApiKey = Readonly<{ id: number; name: string; prefix: string; created_by: string; created_at: Date; last_used_at: Date | null; revoked_at: Date | null }>;

export const createKey = async (name: string, by: string) => {
  const key = `sp_${randomBytes(24).toString("base64url")}`;
  await sql`insert into api_keys (name, prefix, hash, created_by) values (${name}, ${key.slice(0, 7)}, ${hashKey(key)}, ${by})`;
  return key;
};

export const keys = () => sql<ApiKey[]>`select id, name, prefix, created_by, created_at, last_used_at, revoked_at from api_keys order by revoked_at nulls first, created_at desc`;
export const revokeKey = (id: number) => sql`update api_keys set revoked_at = coalesce(revoked_at, now()) where id = ${id}`;

export const keyFor = async (key: string) => {
  const [k] = await sql<{ id: number; name: string }[]>`update api_keys set last_used_at = now() where hash = ${hashKey(key)} and revoked_at is null returning id, name`;
  return k;
};

const monitorCols = sql`component_id, url, keyword, slow_ms, open_incidents, paused, state, fails, since, checked_at, incident_id`;

export const monitors = () => sql<Monitor[]>`select ${monitorCols} from monitors order by component_id`;
export const monitorFor = async (componentId: number) => (await sql<Monitor[]>`select ${monitorCols} from monitors where component_id = ${componentId}`)[0];

export const saveMonitor = (componentId: number, m: MonitorInput) =>
  sql`insert into monitors (component_id, url, keyword, slow_ms, open_incidents, paused)
    values (${componentId}, ${m.url}, ${m.keyword}, ${m.slow_ms}, ${m.open_incidents}, ${m.paused})
    on conflict (component_id) do update set url = excluded.url, keyword = excluded.keyword, slow_ms = excluded.slow_ms,
      open_incidents = excluded.open_incidents, paused = excluded.paused,
      fails = case when monitors.url = excluded.url then monitors.fails else 0 end`;

export const lockMonitor = async (tx: Tx, componentId: number) => (await tx<Monitor[]>`select ${monitorCols} from monitors where component_id = ${componentId} for update`)[0];

export const insertCheck = (tx: Tx, componentId: number, at: Date, c: Pick<Check, "ok" | "ms" | "error">) =>
  tx`insert into checks (component_id, at, ok, ms, error) values (${componentId}, ${at}, ${c.ok}, ${c.ms}, ${c.error})`;

export const saveMonitorState = (tx: Tx, componentId: number, m: Pick<Monitor, "state" | "fails" | "since" | "checked_at" | "incident_id">) =>
  tx`update monitors set state = ${m.state}, fails = ${m.fails}, since = ${m.since}, checked_at = ${m.checked_at}, incident_id = ${m.incident_id} where component_id = ${componentId}`;

export const deleteMonitor = (componentId: number) => sql`delete from monitors where component_id = ${componentId}`;

export const recentChecks = async (perComponent: number): Promise<ReadonlyMap<number, readonly Check[]>> => {
  const rows = await sql<(Check & { component_id: number })[]>`
    select component_id, at, ok, ms, error from (
      select component_id, at, ok, ms, error, row_number() over (partition by component_id order by at desc) as n from checks
    ) c where n <= ${perComponent} order by component_id, at desc`;
  return grouped(rows, (r) => r.component_id, (r): Check => ({ at: r.at, ok: r.ok, ms: r.ms, error: r.error }));
};

export const dropOldChecks = async (olderThan: Date) => (await sql`delete from checks where at < ${olderThan}`).count;
