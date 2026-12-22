import {
  addDays,
  currentState,
  isActive,
  localDate,
  overall,
  sections,
  shownStatus,
  uptimeDays,
  zonedTime,
  type Component,
  type Day,
  type Incident,
  type Shown,
  type Change,
  type Group,
  type Update,
} from "./model.js";
import type * as store from "./store.js";

export const DAYS = 90;

export const historyStart = (now: Date, tz: string) => zonedTime(addDays(localDate(now, tz), -DAYS), "00:00", tz);

type Gathered = Readonly<{
  s: store.Settings;
  now: Date;
  groups: readonly Group[];
  comps: readonly Component[];
  incidents: readonly Incident[];
  changes: ReadonlyMap<number, readonly Change[]>;
  updates: ReadonlyMap<number, readonly Update[]>;
}>;

export type Loaded = ReturnType<typeof pageModel>;

export const pageModel = ({ s, now, groups, comps, incidents, changes, updates }: Gathered) => {
  const tz = s.time_zone;
  const shown = (c: Component): Shown => shownStatus(c, incidents, now);
  const daysOf = (c: Component): readonly Day[] => uptimeDays(c, changes.get(c.id) ?? [], incidents, now, tz, DAYS);
  const startOf = (i: Incident) => i.starts_at ?? i.created_at;
  const active = incidents.filter((i) => isActive(i, now)).toSorted((a, b) => (a.kind === b.kind ? startOf(b).getTime() - startOf(a).getTime() : a.kind === "incident" ? -1 : 1));
  const upcoming = incidents.filter((i) => i.kind === "maintenance" && currentState(i, now) === "scheduled").toSorted((a, b) => startOf(a).getTime() - startOf(b).getTime());
  const today = localDate(now, tz);
  const pastDays = Array.from({ length: 14 }, (_, k) => addDays(today, -k)).map((date) => ({
    date,
    incidents: incidents.filter((i) => localDate(startOf(i), tz) === date && startOf(i) <= now),
  }));
  return {
    s,
    now,
    groups,
    comps,
    incidents,
    updates,
    names: new Map(comps.map((c) => [c.id, c.name])),
    shown,
    daysOf,
    sections: sections(groups, comps),
    overall: overall(comps.map(shown)),
    active,
    upcoming,
    pastDays,
  };
};
