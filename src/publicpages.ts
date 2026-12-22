import { localDate, type Incident } from "./model.js";

export const cacheControl = (audience: string, demo: boolean, seconds: number) => (audience === "anonymous" && !demo ? `public, max-age=${seconds}` : "private, no-store");

export const monthOf = (d: Date, tz: string) => localDate(d, tz).slice(0, 7);

export const monthShown = (asked: string | undefined, now: Date, tz: string) => {
  const thisMonth = monthOf(now, tz);
  const month = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) && asked <= thisMonth ? asked : thisMonth;
  return { month, thisMonth };
};

export const shiftMonth = (month: string, n: number) => {
  const [y, mo] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export const monthLinks = (month: string, thisMonth: string, firstMonth: string) => ({
  prev: shiftMonth(month, -1) >= firstMonth ? shiftMonth(month, -1) : undefined,
  next: month < thisMonth ? shiftMonth(month, 1) : undefined,
});

export const startedBy = (incidents: readonly Incident[], now: Date) => incidents.filter((i) => (i.starts_at ?? i.created_at) <= now);

export const inFeed = (incidents: readonly Incident[], now: Date) => incidents.filter((i) => (i.starts_at ?? i.created_at) <= now || i.kind === "maintenance");

export const confirmationNotice = (sent: "sent" | "demo") => (sent === "demo" ? "Demo: confirmation email recorded, not sent." : "Check your email to confirm.");

export const manageLink = (staff: boolean, incidentId: number) => (staff ? `/admin/incidents/${incidentId}` : undefined);
