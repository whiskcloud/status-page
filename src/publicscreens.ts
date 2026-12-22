import { html } from "hono/html";
import type { Component, Incident, Shown, Update } from "./model.js";
import { zonedTime } from "./model.js";
import { manageLink, monthLinks, monthOf, monthShown, shiftMonth } from "./publicpages.js";
import type * as store from "./store.js";
import { icon } from "./views/icons.js";
import { historyPage, incidentPage, tokenPage } from "./views/public.js";

const demoCard = html`<form class="card demo-card" method="post" action="/demo/start" data-challenge>
  <div><h2>Live demo</h2><span class="muted small">Post incidents, change statuses, schedule maintenance</span></div>
  <button class="btn primary" type="submit">${icon.right} Look around</button>
</form>`;

export const cardFor = (demo: boolean, staff: boolean) => (demo && !staff ? demoCard : undefined);

const namesOf = (comps: readonly Component[]) => new Map(comps.map((x) => [x.id, x.name]));
const statusNow = (x: Component): Shown => x.status;

export const incidentView = (p: {
  s: store.Settings;
  now: Date;
  i: Incident;
  comps: readonly Component[];
  updates: ReadonlyMap<number, readonly Update[]>;
  staff: boolean;
}) => ({
  title: p.i.title,
  body: incidentPage({ s: p.s, now: p.now, i: p.i, updates: p.updates, names: namesOf(p.comps), shown: statusNow, manage: manageLink(p.staff, p.i.id) }),
});

export const monthRange = (asked: string | undefined, now: Date, tz: string) => {
  const { month, thisMonth } = monthShown(asked, now, tz);
  return { month, thisMonth, from: zonedTime(`${month}-01`, "00:00", tz), to: zonedTime(`${shiftMonth(month, 1)}-01`, "00:00", tz) };
};

export const historyView = (p: {
  s: store.Settings;
  now: Date;
  month: string;
  thisMonth: string;
  first: Date | null;
  incidents: readonly Incident[];
  comps: readonly Component[];
  updates: ReadonlyMap<number, readonly Update[]>;
}) =>
  historyPage({
    s: p.s,
    now: p.now,
    month: p.month,
    incidents: p.incidents,
    updates: p.updates,
    names: namesOf(p.comps),
    shown: statusNow,
    ...monthLinks(p.month, p.thisMonth, monthOf(p.first ?? p.now, p.s.time_zone)),
  });

export const expiredScreen = () => ({ body: tokenPage({ title: "This link has expired", error: "Subscribe again to get a new one." }), status: 404 as const });

export const subscribedScreen = () => ({ body: tokenPage({ title: "Subscribed", done: "You'll get an email for each incident and maintenance update." }), status: 200 as const });

export const confirmScreen = (sub: store.Subscriber | undefined, path: string) => {
  if (!sub) return expiredScreen();
  if (sub.confirmed_at) return subscribedScreen();
  return { body: tokenPage({ title: "Confirm your subscription", action: path, button: "Confirm" }), status: 200 as const };
};

export const unsubscribedScreen = () => tokenPage({ title: "Unsubscribed", done: "You won't get any more emails." });

export const unsubscribeScreen = (sub: store.Subscriber | undefined, path: string) =>
  sub ? tokenPage({ title: `Unsubscribe ${sub.email}`, action: path, button: "Unsubscribe" }) : unsubscribedScreen();
