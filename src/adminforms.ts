import { windowFrom, type Body } from "./forms.js";
import { text } from "./http.js";
import { cleanEmail, cleanUrl, isColor, isTimeZone, type Component, type Group, type Incident } from "./model.js";
import { DEMO_HOSTS } from "./monitor.js";

export const pageNumber = (n: number) => Math.max(1, Math.min(10_000, n || 1));

export const kindFrom = (v: string | undefined) => (v === "maintenance" ? "maintenance" : "incident");

export const newIncidentTitle = (kind: "incident" | "maintenance") => (kind === "maintenance" ? "Schedule maintenance" : "New incident");

export const notifyKept = (v: unknown) => (v === "on" ? "on" : "off");

export const editedComponents = (value: unknown, comps: readonly Pick<Component, "id">[]) => {
  const known = new Set(comps.map((x) => x.id));
  return [...new Set((Array.isArray(value) ? value : value ? [value] : []).map(Number))].filter((x) => known.has(x));
};

export const moveDirection = (v: unknown) => (v === "up" ? -1 : 1);

const supportUrl = (support: string) => (support.startsWith("mailto:") && cleanEmail(support.slice(7)) ? support : cleanUrl(support));
const sender = (from: string) => (from ? (cleanEmail(from) ?? "") : "");

export const settingsFrom = (b: Readonly<Record<string, unknown>>, name: string, demo: boolean) => {
  const tz = text(b.time_zone, 64);
  const from = text(b.email_from, 254);
  const logo = text(b.logo_upload, 64);
  const support = text(b.support_url, 500);
  return {
    name,
    accent: isColor(b.accent) ? b.accent.toLowerCase() : "#2f5d8a",
    website_url: cleanUrl(b.website_url),
    support_url: supportUrl(support),
    time_zone: isTimeZone(tz) ? tz : "UTC",
    logo_upload: /^[A-Za-z0-9_-]{1,64}$/.test(logo) ? logo : null,
    ...(demo ? {} : { email_from: sender(from) }),
  };
};

export const isLogoType = (type: string) => ["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(type);

export const uploadsBlocked = (demo: boolean, local: boolean) => demo || local;

export const zoneChoices = (zones: readonly string[], current: string) => (zones.includes(current) ? zones : [current, ...zones]);

const cell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""');

export const subscribersCsv = (rows: readonly Readonly<{ email: string; confirmed_at: Date }>[]) =>
  `${["email,confirmed_at", ...rows.map((r) => `"${cell(r.email)}","${r.confirmed_at.toISOString()}"`)].join("\r\n")}\r\n`;

export const statusFor = (error: string | undefined): 200 | 400 => (error ? 400 : 200);

export const editedWindow = (i: Pick<Incident, "kind" | "starts_at" | "ends_at">, b: Body, tz: string) =>
  i.kind === "maintenance" ? windowFrom(b, tz) : { ok: true as const, value: { starts_at: i.starts_at, ends_at: i.ends_at } };

export const knownGroup = (groups: readonly Group[], id: number) => (groups.some((g) => g.id === id) ? id : null);

export const siblingsOf = (all: readonly Component[], of: Component) => all.filter((x) => x.group_id === of.group_id).map((x) => x.id);

export const allowedHosts = (demo: boolean) => (demo ? DEMO_HOSTS : undefined);
