//purity:shell
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { demoOn } from "../demo.js";
import { atom, badge, statusJson, summaryJson } from "../feeds.js";
import { loadPage } from "../load.js";
import { cleanEmail, zonedTime, type Component, type Shown } from "../model.js";
import { cacheControl, confirmationNotice, inFeed, manageLink, monthLinks, monthOf, monthShown, shiftMonth, startedBy } from "../publicpages.js";
import { sendConfirmation } from "../notify.js";
import * as store from "../store.js";
import { historyPage, incidentPage, statusPage, subscribePage, tokenPage } from "../views/public.js";
import { icon } from "../views/icons.js";
import { flash, form, idParam, text } from "../http.js";
import { canPost } from "../identity.js";
import { notFound, render, who } from "../web.js";
import { log, publicUrl } from "../whisk.js";

const cacheFor = (c: Context, seconds: number) => {
  c.header("Cache-Control", cacheControl(who(c).audience, demoOn, seconds));
};

const demoCard = html`<form class="card demo-card" method="post" action="/demo/start" data-challenge>
  <div><h2>Live demo</h2><span class="muted small">Post incidents, change statuses, schedule maintenance</span></div>
  <button class="btn primary" type="submit">${icon.right} Look around</button>
</form>`;

const cardFor = (demo: boolean, staff: boolean) => (demo && !staff ? demoCard : undefined);

export const publicRoutes = (app: Hono) => {
  app.get("/", async (c) => {
    const p = await loadPage();
    const staff = canPost(who(c));
    cacheFor(c, 15);
    return render(c, p.s.name, statusPage({ ...p, flash: flash(c), demoCard: cardFor(demoOn, staff) }), { s: p.s });
  });

  app.get("/incidents/:id", async (c) => {
    const i = await store.incidentById(idParam(c));
    if (!i) return notFound(c);
    const [s, comps, updates] = await Promise.all([store.settings(), store.components(), store.updatesFor([i.id])]);
    const now = new Date();
    cacheFor(c, 15);
    return render(
      c,
      i.title,
      incidentPage({
        s,
        now,
        i,
        updates,
        names: new Map(comps.map((x) => [x.id, x.name])),
        shown: (x: Component): Shown => x.status,
        manage: manageLink(canPost(who(c)), i.id),
      }),
      { s },
    );
  });

  const history = async (c: Context, month?: string) => {
    const s = await store.settings();
    const now = new Date();
    const { month: m, thisMonth } = monthShown(month, now, s.time_zone);
    const from = zonedTime(`${m}-01`, "00:00", s.time_zone);
    const to = zonedTime(`${shiftMonth(m, 1)}-01`, "00:00", s.time_zone);
    const [incidents, first, comps] = await Promise.all([store.incidentsBetween(from, to), store.firstIncidentAt(), store.components()]);
    const visible = startedBy(incidents, now);
    const updates = await store.updatesFor(visible.map((i) => i.id));
    const firstMonth = monthOf(first ?? now, s.time_zone);
    cacheFor(c, 60);
    return render(
      c,
      "Incident history",
      historyPage({
        s,
        now,
        month: m,
        incidents: visible,
        updates,
        names: new Map(comps.map((x) => [x.id, x.name])),
        shown: (x: Component): Shown => x.status,
        ...monthLinks(m, thisMonth, firstMonth),
      }),
      { s },
    );
  };
  app.get("/history", (c) => history(c));
  app.get("/history/:month", (c) => history(c, c.req.param("month")));

  app.get("/subscribe", async (c) => render(c, "Subscribe", subscribePage(await store.settings(), {})));

  app.post("/subscribe", async (c) => {
    const s = await store.settings();
    const b = await form(c);
    const raw = text(b.email, 254);
    const email = cleanEmail(raw);
    if (!email) return render(c, "Subscribe", subscribePage(s, { error: "Enter a valid email address.", email: raw }), { status: 400, s });
    const sub = await store.subscribe(email);
    if (sub.confirmed_at) return render(c, "Subscribe", subscribePage(s, { done: "You're already subscribed." }), { s });
    try {
      const sent = await sendConfirmation(sub);
      return render(c, "Subscribe", subscribePage(s, { done: confirmationNotice(sent) }), { s });
    } catch (err) {
      log.warn({ err: String(err) }, "confirmation email failed");
      return render(c, "Subscribe", subscribePage(s, { error: "The confirmation email could not be sent. Try again shortly.", email }), { status: 502, s });
    }
  });

  app.get("/subscribe/confirm/:token", async (c) => {
    const sub = await store.subscriberByToken(c.req.param("token"));
    if (!sub) return render(c, "Confirm", tokenPage({ title: "This link has expired", error: "Subscribe again to get a new one." }), { status: 404 });
    if (sub.confirmed_at) return render(c, "Confirm", tokenPage({ title: "Subscribed", done: "You'll get an email for each incident and maintenance update." }));
    return render(c, "Confirm", tokenPage({ title: "Confirm your subscription", action: c.req.path, button: "Confirm" }));
  });
  app.post("/subscribe/confirm/:token", async (c) => {
    const sub = await store.subscriberByToken(c.req.param("token"));
    if (!sub) return render(c, "Confirm", tokenPage({ title: "This link has expired", error: "Subscribe again to get a new one." }), { status: 404 });
    await store.confirmSubscriber(sub.id);
    return render(c, "Confirm", tokenPage({ title: "Subscribed", done: "You'll get an email for each incident and maintenance update." }));
  });

  app.get("/unsubscribe/:token", async (c) => {
    const sub = await store.subscriberByToken(c.req.param("token"));
    if (!sub) return render(c, "Unsubscribe", tokenPage({ title: "Unsubscribed", done: "You won't get any more emails." }));
    return render(c, "Unsubscribe", tokenPage({ title: `Unsubscribe ${sub.email}`, action: c.req.path, button: "Unsubscribe" }));
  });
  app.post("/unsubscribe/:token", async (c) => {
    const sub = await store.subscriberByToken(c.req.param("token"));
    if (sub) await store.removeSubscriber(sub.id);
    return render(c, "Unsubscribe", tokenPage({ title: "Unsubscribed", done: "You won't get any more emails." }));
  });

  app.get("/feed.atom", async (c) => {
    const p = await loadPage();
    c.header("Cache-Control", "public, max-age=60");
    return c.body(atom(p.s, publicUrl(), inFeed(p.incidents, p.now), p.updates, p.now), 200, {
      "content-type": "application/atom+xml; charset=utf-8",
    });
  });

  app.get("/badge.svg", async (c) => {
    const p = await loadPage();
    c.header("Cache-Control", "public, max-age=60");
    return c.body(badge(p.overall), 200, { "content-type": "image/svg+xml" });
  });

  const shapes = { status: statusJson, summary: summaryJson };
  const json = async (c: Context, shape: keyof typeof shapes) => {
    const p = await loadPage();
    c.header("Cache-Control", "public, max-age=30");
    c.header("Access-Control-Allow-Origin", "*");
    const data = { ...p, base: publicUrl() };
    return c.json(shapes[shape](data));
  };
  app.get("/api/v2/status.json", (c) => json(c, "status"));
  app.get("/api/v2/summary.json", (c) => json(c, "summary"));

};
