//purity:shell
import { randomBytes } from "node:crypto";
import type { Sql, Tx } from "./db.js";
import { hasRows, sample } from "./sample.js";
import { writeRows, type SampleWrites } from "./sampleRows.js";

const writesOn = (tx: Tx): SampleWrites => ({
  nameSettings: (name, websiteUrl) => tx`update settings set name = ${name}, website_url = ${websiteUrl} where id = 1`,
  insertGroup: async (name, position) => (await tx<{ id: number }[]>`insert into component_groups (name, position) values (${name}, ${position}) returning id`)[0].id,
  insertComponent: async (c, groupId, position, created) =>
    (
      await tx<{ id: number }[]>`insert into components (name, description, group_id, position, created_at)
      values (${c.name}, ${c.description}, ${groupId}, ${position}, ${created}) returning id`
    )[0].id,
  insertIncident: async (i, asOf) =>
    (
      await tx<{ id: number }[]>`insert into incidents (kind, title, impact, state, starts_at, ends_at, resolved_at, created_by, created_at)
      values (${i.kind}, ${i.title}, ${i.impact}, ${asOf.state}, ${asOf.starts_at}, ${asOf.ends_at},
        ${asOf.resolved_at}, 'sample', ${asOf.created_at}) returning id`
    )[0].id,
  linkComponent: (incidentId, componentId) => tx`insert into incident_components (incident_id, component_id) values (${incidentId}, ${componentId})`,
  insertUpdate: (incidentId, u) => tx`insert into incident_updates (incident_id, state, body, notify, author, at) values (${incidentId}, ${u.state}, ${u.body}, true, 'sample', ${u.at})`,
  changeStatus: async (componentId, status, at) => {
    await tx`insert into status_changes (component_id, status, at) values (${componentId}, ${status}, ${at})`;
    await tx`update components set status = ${status} where id = ${componentId}`;
  },
  insertMonitor: (componentId, m, now, since) => tx`insert into monitors (component_id, url, keyword, checked_at, since) values (${componentId}, ${m.url}, ${m.keyword}, ${now}, ${since})`,
  insertChecks: (componentId, checks) => tx`insert into checks ${tx(checks.map((c) => ({ component_id: componentId, at: c.at, ok: true, ms: c.ms, error: "" })))}`,
  insertSubscriber: (email, at) =>
    tx`insert into subscribers (email, token, confirmed_at, created_at) values (${email}, ${randomBytes(24).toString("base64url")}, ${at}, ${at})`,
});

export const writeSample = (tx: Tx, now: Date) => writeRows(writesOn(tx), sample(now), now);

export const seedIfEmpty = (sql: Sql, now = new Date()) =>
  sql.begin(async (tx) => {
    const [{ n }] = await tx<{ n: number }[]>`select (select count(*) from components) + (select count(*) from incidents) + (select count(*) from component_groups) as n`;
    const filled = hasRows(n);
    if (filled) return false;
    await writeSample(tx, now);
    return true;
  });
