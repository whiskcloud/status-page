import { editedComponents, editedWindow, isLogoType, newIncidentTitle, statusFor, zoneChoices } from "./adminforms.js";
import type { Body } from "./forms.js";
import { text } from "./http.js";
import { isOpen, sections, type Component, type Group, type Incident, type Kind, type Update } from "./model.js";
import type { Check, Monitor } from "./monitor.js";
import type { Loaded } from "./pagemodel.js";
import type * as store from "./store.js";
import { componentsPage, incidentList, manageIncident, newIncidentPage, overview, settingsPage, subscribersPage } from "./views/admin.js";

const PAGE = 50;

type Seen = Readonly<{ admin: boolean; now: Date; flash?: string }>;
type Counts = Readonly<{ confirmed: number; waiting: number }>;

const namesOf = (comps: readonly Component[]) => new Map(comps.map((x) => [x.id, x.name]));

export const pageWindow = (page: number) => ({ page, limit: PAGE + 1, offset: (page - 1) * PAGE });

export const overviewView = ({ p, counts, flash, admin }: { p: Loaded; counts: Counts; flash?: string; admin: boolean }) => {
  const open = p.incidents.filter((i) => isOpen(i, p.now));
  return { title: "Manage", body: overview({ ...p, flash, admin, open, subscribers: counts.confirmed }), s: p.s };
};

export const incidentsView = (p: Seen & { s: store.Settings; rows: readonly Incident[]; comps: readonly Component[]; page: number }) => ({
  title: "Incidents",
  body: incidentList({ s: p.s, now: p.now, flash: p.flash, admin: p.admin, incidents: p.rows.slice(0, PAGE), names: namesOf(p.comps), page: p.page, more: p.rows.length > PAGE }),
  s: p.s,
});

export const newIncidentView = (
  p: Seen & { s: store.Settings; groups: readonly Group[]; comps: readonly Component[]; counts: Counts; kind: Kind; error?: string; v: Body },
) => ({
  title: newIncidentTitle(p.kind),
  body: newIncidentPage({ s: p.s, now: p.now, admin: p.admin, kind: p.kind, sections: sections(p.groups, p.comps), subscribers: p.counts.confirmed, error: p.error, v: p.v }),
  s: p.s,
  status: statusFor(p.error),
});

export const manageView = (
  p: Seen & {
    s: store.Settings;
    i: Incident;
    groups: readonly Group[];
    comps: readonly Component[];
    updates: readonly Update[];
    totals: ReadonlyMap<number, Readonly<Record<string, number>>>;
    counts: Counts;
    error?: string;
  },
) => ({
  title: p.i.title,
  body: manageIncident({
    s: p.s,
    now: p.now,
    admin: p.admin,
    flash: p.flash,
    error: p.error,
    i: p.i,
    updates: p.updates.map((u) => ({ ...u, totals: p.totals.get(u.id) })),
    sections: sections(p.groups, p.comps),
    comps: p.comps,
    subscribers: p.counts.confirmed,
  }),
  s: p.s,
  status: statusFor(p.error),
});

export const componentsView = (
  p: Seen & {
    s: store.Settings;
    groups: readonly Group[];
    comps: readonly Component[];
    monitors: readonly Monitor[];
    checks: ReadonlyMap<number, readonly Check[]>;
    error?: string;
  },
) => ({
  title: "Components",
  body: componentsPage({
    admin: p.admin,
    flash: p.flash,
    error: p.error,
    groups: p.groups,
    comps: p.comps,
    sections: sections(p.groups, p.comps),
    monitors: new Map(p.monitors.map((m) => [m.component_id, m])),
    checks: p.checks,
    tz: p.s.time_zone,
    now: p.now,
  }),
  status: statusFor(p.error),
});

export const subscribersView = (p: {
  s: store.Settings;
  now: Date;
  flash?: string;
  counts: Counts;
  list: readonly store.Subscriber[];
  emails: readonly (store.EmailRow & { created_at: Date })[];
  page: number;
  demo: boolean;
}) => ({ title: "Subscribers", body: subscribersPage({ ...p, list: p.list.slice(0, PAGE), more: p.list.length > PAGE }), s: p.s });

export const settingsView = (p: {
  s: store.Settings;
  keys: readonly store.ApiKey[];
  zones: readonly string[];
  demo: boolean;
  uploads: boolean;
  base: string;
  now: Date;
  flash?: string;
  error?: string;
  newKey?: string;
}) => ({ title: "Settings", body: settingsPage({ ...p, zones: zoneChoices(p.zones, p.s.time_zone) }), s: p.s, status: statusFor(p.error) });

export const incidentEdit = (i: Incident, title: string, b: Body, comps: readonly Component[], tz: string) => {
  const window = editedWindow(i, b, tz);
  return window.ok ? { ok: true as const, value: { title, component_ids: editedComponents(b.component, comps), ...window.value } } : window;
};

export const componentInput = (b: Body) => {
  const name = text(b.name, 80);
  return name ? { ok: true as const, value: { name, description: text(b.description, 140) } } : { ok: false as const, error: "Give the component a name." };
};

export const logoUpload = (blocked: boolean, type: string) => {
  if (blocked) return { ok: false as const, error: { code: "UPLOADS_OFF", message: "Uploads are off here.", fix: "Deploy the app to Whisk." } };
  if (!isLogoType(type)) return { ok: false as const, error: { code: "NOT_AN_IMAGE", message: "The logo must be a PNG, JPEG, WebP or SVG.", fix: "Pick another file." } };
  return { ok: true as const, value: { filename: "logo", content_type: type, max_bytes: 2_000_000, visibility: "public" } };
};

export const keyName = (value: unknown) => text(value, 60) || "API key";
