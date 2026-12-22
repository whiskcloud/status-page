import type { Hono } from "hono";
import { notFound, type On, type Page, type PageHandler } from "../answers.js";
import { atom, badge, statusJson, summaryJson } from "../feeds.js";
import { flash, idParam, text } from "../http.js";
import { canPost } from "../identity.js";
import { loadPage } from "../load.js";
import { cleanEmail } from "../model.js";
import { sendConfirmation } from "../notify.js";
import type { Io } from "../ports.js";
import { cacheControl, confirmationNotice, inFeed, startedBy } from "../publicpages.js";
import { cardFor, confirmScreen, expiredScreen, historyView, incidentView, monthRange, subscribedScreen, unsubscribedScreen, unsubscribeScreen } from "../publicscreens.js";
import type { Settings, Subscriber } from "../store.js";
import { statusPage, subscribePage } from "../views/public.js";

const cached = (audience: string, demo: boolean, seconds: number) => ({ "Cache-Control": cacheControl(audience, demo, seconds) });

const home: PageHandler = (io, req) =>
  loadPage(io).then((p) => ({
    title: p.s.name,
    body: statusPage({ ...p, flash: flash(req), demoCard: cardFor(io.demo, canPost(req.id)) }),
    s: p.s,
    headers: cached(req.id.audience, io.demo, 15),
  }));

const incident: PageHandler = (io, req) =>
  io.store.incidentById(idParam(req)).then((i) => {
    if (!i) return notFound();
    return io.all([io.store.settings(), io.store.components(), io.store.updatesFor([i.id])]).then(([s, comps, updates]) => {
      const view = incidentView({ s, now: io.now(), i, comps, updates, staff: canPost(req.id) });
      return { ...view, s, headers: cached(req.id.audience, io.demo, 15) };
    });
  });

const history: PageHandler = (io, req) =>
  io.store.settings().then((s) => {
    const now = io.now();
    const { month, thisMonth, from, to } = monthRange(req.param("month"), now, s.time_zone);
    return io.all([io.store.incidentsBetween(from, to), io.store.firstIncidentAt(), io.store.components()]).then(([incidents, first, comps]) => {
      const visible = startedBy(incidents, now);
      return io.store.updatesFor(visible.map((i) => i.id)).then((updates) => ({
        title: "Incident history",
        body: historyView({ s, now, month, thisMonth, first, incidents: visible, comps, updates }),
        s,
        headers: cached(req.id.audience, io.demo, 60),
      }));
    });
  });

const subscribeForm: PageHandler = (io) => io.store.settings().then((s) => ({ title: "Subscribe", body: subscribePage(s, {}) }));

const confirmFirst = (io: Io, s: Settings, sub: Subscriber, email: string): Promise<Page> =>
  sendConfirmation(io, sub)
    .then((sent): Page => ({ title: "Subscribe", body: subscribePage(s, { done: confirmationNotice(sent) }), s }))
    .catch((err: unknown): Page => {
      io.log.warn({ err: String(err) }, "confirmation email failed");
      return { title: "Subscribe", body: subscribePage(s, { error: "The confirmation email could not be sent. Try again shortly.", email }), status: 502, s };
    });

export const subscribe: PageHandler = (io, req) =>
  io.store.settings().then((s) =>
    req.form().then((b) => {
      const raw = text(b.email, 254);
      const email = cleanEmail(raw);
      if (!email) return { title: "Subscribe", body: subscribePage(s, { error: "Enter a valid email address.", email: raw }), status: 400, s };
      return io.store.subscribe(email).then((sub) => {
        if (sub.confirmed_at) return { title: "Subscribe", body: subscribePage(s, { done: "You're already subscribed." }), s };
        return confirmFirst(io, s, sub, email);
      });
    }),
  );

const subscriberOf: (io: Io, token: string | undefined) => Promise<Subscriber | undefined> = (io, token) => io.store.subscriberByToken(token ?? "");

const confirmForm: PageHandler = (io, req) => subscriberOf(io, req.param("token")).then((sub) => ({ title: "Confirm", ...confirmScreen(sub, req.path) }));

const confirm: PageHandler = (io, req) =>
  subscriberOf(io, req.param("token")).then((sub) => {
    if (!sub) return { title: "Confirm", ...expiredScreen() };
    return io.store.confirmSubscriber(sub.id).then(() => ({ title: "Confirm", body: subscribedScreen().body }));
  });

const unsubscribeForm: PageHandler = (io, req) => subscriberOf(io, req.param("token")).then((sub) => ({ title: "Unsubscribe", body: unsubscribeScreen(sub, req.path) }));

const unsubscribe: PageHandler = (io, req) =>
  subscriberOf(io, req.param("token"))
    .then((sub) => (sub ? io.store.removeSubscriber(sub.id) : undefined))
    .then(() => ({ title: "Unsubscribe", body: unsubscribedScreen() }));

const PUBLIC_MINUTE = { "Cache-Control": "public, max-age=60" };

const feed: PageHandler = (io) =>
  loadPage(io).then((p) => ({
    content: atom(p.s, io.publicUrl(), inFeed(p.incidents, p.now), p.updates, p.now),
    type: { "content-type": "application/atom+xml; charset=utf-8" },
    headers: PUBLIC_MINUTE,
  }));

const badgeImage: PageHandler = (io) => loadPage(io).then((p) => ({ content: badge(p.overall), type: { "content-type": "image/svg+xml" }, headers: PUBLIC_MINUTE }));

const shapes = { status: statusJson, summary: summaryJson };
const json =
  (shape: keyof typeof shapes): PageHandler =>
  (io) =>
    loadPage(io).then((p) => ({
      json: shapes[shape]({ ...p, base: io.publicUrl() }),
      headers: { "Cache-Control": "public, max-age=30", "Access-Control-Allow-Origin": "*" },
    }));

export const publicRoutes = (app: Hono, on: On) => {
  app.get("/", on.page(home));
  app.get("/incidents/:id", on.page(incident));
  app.get("/history", on.page(history));
  app.get("/history/:month", on.page(history));
  app.get("/subscribe", on.page(subscribeForm));
  app.post("/subscribe", on.page(subscribe));
  app.get("/subscribe/confirm/:token", on.page(confirmForm));
  app.post("/subscribe/confirm/:token", on.page(confirm));
  app.get("/unsubscribe/:token", on.page(unsubscribeForm));
  app.post("/unsubscribe/:token", on.page(unsubscribe));
  app.get("/feed.atom", on.page(feed));
  app.get("/badge.svg", on.page(badgeImage));
  app.get("/api/v2/status.json", on.page(json("status")));
  app.get("/api/v2/summary.json", on.page(json("summary")));
};
