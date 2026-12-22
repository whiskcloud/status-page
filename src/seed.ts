//purity:shell
import { randomBytes } from "node:crypto";
import type { Sql, Tx } from "./db.js";
import { hasRows, impliedChanges, incidentAsOf, sample, sampleChecks } from "./sample.js";

const inTurn = <T, R>(items: readonly T[], work: (item: T, index: number) => Promise<R>) =>
  items.reduce(async (done, item, i) => [...(await done), await work(item, i)], Promise.resolve<readonly R[]>([]));

export const writeSample = async (tx: Tx, now: Date) => {
  const s = sample(now);
  await tx`update settings set name = ${s.name}, website_url = ${s.website_url} where id = 1`;
  const groupIds = new Map(
    await inTurn(s.groups, async (name, i) => {
      const [g] = await tx<{ id: number }[]>`insert into component_groups (name, position) values (${name}, ${i + 1}) returning id`;
      return [name, g.id] as const;
    }),
  );
  const ids = new Map(
    await inTurn(s.components, async (c, i) => {
      const [row] = await tx<{ id: number }[]>`insert into components (name, description, group_id, position, created_at)
      values (${c.name}, ${c.description}, ${groupIds.get(c.group ?? "") ?? null}, ${i + 1}, ${s.created}) returning id`;
      return [c.key, row.id] as const;
    }),
  );
  for (const i of s.incidents) {
    const asOf = incidentAsOf(i, now);
    const [row] = await tx<{ id: number }[]>`insert into incidents (kind, title, impact, state, starts_at, ends_at, resolved_at, created_by, created_at)
      values (${i.kind}, ${i.title}, ${i.impact}, ${asOf.state}, ${asOf.starts_at}, ${asOf.ends_at},
        ${asOf.resolved_at}, 'sample', ${asOf.created_at}) returning id`;
    for (const key of i.components) await tx`insert into incident_components (incident_id, component_id) values (${row.id}, ${ids.get(key)!})`;
    for (const u of asOf.updates) await tx`insert into incident_updates (incident_id, state, body, notify, author, at) values (${row.id}, ${u.state}, ${u.body}, true, 'sample', ${u.at})`;
    for (const c of impliedChanges(i, now)) {
      await tx`insert into status_changes (component_id, status, at) values (${ids.get(c.key)!}, ${c.status}, ${c.at})`;
      await tx`update components set status = ${c.status} where id = ${ids.get(c.key)!}`;
    }
  }
  for (const [n, m] of s.monitors.entries()) {
    const id = ids.get(m.key)!;
    await tx`insert into monitors (component_id, url, keyword, checked_at, since) values (${id}, ${m.url}, ${m.keyword}, ${now}, ${s.created})`;
    await tx`insert into checks ${tx(sampleChecks(now, n).map((c) => ({ component_id: id, at: c.at, ok: true, ms: c.ms, error: "" })))}`;
  }
  for (const email of s.subscribers)
    await tx`insert into subscribers (email, token, confirmed_at, created_at) values (${email}, ${randomBytes(24).toString("base64url")}, ${s.created}, ${s.created})`;
};

export const seedIfEmpty = (sql: Sql, now = new Date()) =>
  sql.begin(async (tx) => {
    const [{ n }] = await tx<{ n: number }[]>`select (select count(*) from components) + (select count(*) from incidents) + (select count(*) from component_groups) as n`;
    const filled = hasRows(n);
    if (filled) return false;
    await writeSample(tx, now);
    return true;
  });
