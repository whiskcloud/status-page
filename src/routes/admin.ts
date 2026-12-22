import type { Hono } from "hono";
import { allowedHosts, kindFrom, knownGroup, moveDirection, notifyKept, pageNumber, settingsFrom, siblingsOf, subscribersCsv, uploadsBlocked } from "../adminforms.js";
import { componentInput, componentsView, incidentEdit, incidentsView, keyName, logoUpload, manageView, newIncidentView, overviewView, pageWindow, settingsView, subscribersView } from "../adminpages.js";
import { forbidden, notFound, redirect, type Answer, type On, type PageHandler, type PageRequest } from "../answers.js";
import { changedStatuses, newIncident, newUpdate, type Body } from "../forms.js";
import { flash, idParam, posInt, text } from "../http.js";
import { authorName, canAdmin, canPost } from "../identity.js";
import { loadPage } from "../load.js";
import { move, type Component, type Incident } from "../model.js";
import { monitorFrom } from "../monitor.js";
import { runChecks } from "../monitorRun.js";
import { announce } from "../notify.js";
import type { Io } from "../ports.js";
import { message } from "../views/public.js";

const isAdmin = (req: PageRequest) => canAdmin(req.id);
const windowOf = (req: PageRequest) => pageWindow(pageNumber(posInt(req.query("page"))));

export const teamOnly = (req: PageRequest): Answer | undefined =>
  canPost(req.id) ? undefined : { title: "Not allowed", body: message("This page is for the business's team"), status: 403 };

export const adminOnly = (req: PageRequest): Answer | undefined => (isAdmin(req) ? undefined : forbidden());

const withIncident = (io: Io, req: PageRequest, then: (i: Incident) => Answer | Promise<Answer>) =>
  io.store.incidentById(idParam(req)).then((i) => (i ? then(i) : notFound()));
const withComponent = (io: Io, req: PageRequest, then: (comp: Component) => Answer | Promise<Answer>) =>
  io.store.componentById(idParam(req)).then((comp) => (comp ? then(comp) : notFound()));

const overview: PageHandler = (io, req) =>
  loadPage(io).then((p) =>
    io.store.subscriberCounts().then((counts) => ({ ...overviewView({ p, counts, flash: flash(req), admin: isAdmin(req) }), staff: true })),
  );

const saveStatuses: PageHandler = (io, req) =>
  req.form().then((b) =>
    io.store.components().then((comps) => {
      const changes = changedStatuses(b, comps);
      const saved = changes.size ? io.begin((tx) => io.store.setStatuses(tx, changes)) : Promise.resolve();
      return saved.then(() => redirect("/admin?ok=statuses"));
    }),
  );

const incidents: PageHandler = (io, req) => {
  const { page, limit, offset } = windowOf(req);
  return io
    .all([io.store.settings(), io.store.incidentPage(limit, offset), io.store.components()])
    .then(([s, rows, comps]) => ({ ...incidentsView({ s, rows, comps, page, now: io.now(), flash: flash(req), admin: isAdmin(req) }), staff: true }));
};

const newForm = (io: Io, req: PageRequest, v: Body, error?: string): Promise<Answer> =>
  io.all([io.store.settings(), io.store.groups(), io.store.components(), io.store.subscriberCounts()]).then(([s, groups, comps, counts]) => ({
    ...newIncidentView({ s, groups, comps, counts, kind: kindFrom(req.query("kind")), v, error, now: io.now(), admin: isAdmin(req) }),
    staff: true,
  }));

const createIncident: PageHandler = (io, req) =>
  req.form().then((b) =>
    io.all([io.store.settings(), io.store.components()]).then(([s, comps]) => {
      const r = newIncident(b, kindFrom(req.query("kind")), comps, s.time_zone, io.now());
      if (!r.ok) return newForm(io, req, { ...b, notify: notifyKept(b.notify) }, r.error);
      return io.store
        .createIncident({ ...r.value, author: authorName(req.id) })
        .then(({ id, update_id }) => (r.value.notify ? announce(io, update_id) : Promise.resolve()).then(() => redirect(`/admin/incidents/${id}?ok=created`)));
    }),
  );

const managed = (io: Io, req: PageRequest, i: Incident, error?: string): Promise<Answer> =>
  io
    .all([io.store.settings(), io.store.groups(), io.store.components(), io.store.updatesFor([i.id]), io.store.subscriberCounts()])
    .then(([s, groups, comps, byIncident, counts]) => {
      const updates = byIncident.get(i.id) ?? [];
      return io.store.emailTotals(updates.map((u) => u.id)).then((totals) => ({
        ...manageView({ s, i, groups, comps, updates, totals, counts, error, now: io.now(), flash: flash(req), admin: isAdmin(req) }),
        staff: true,
      }));
    });

const manageAgain = (io: Io, req: PageRequest, id: number, error: string) => io.store.incidentById(id).then((i) => (i ? managed(io, req, i, error) : notFound()));

const manage: PageHandler = (io, req) => withIncident(io, req, (i) => managed(io, req, i));

const postUpdate: PageHandler = (io, req) =>
  withIncident(io, req, (i) => {
    const now = io.now();
    return req.form().then((b) => {
      const r = newUpdate(b, i, now);
      if (!r.ok) return manageAgain(io, req, i.id, r.error);
      const started = r.value.startsNow
        ? io.store.editIncident(i.id, { title: i.title, component_ids: i.component_ids, starts_at: now, ends_at: i.ends_at })
        : Promise.resolve();
      return started
        .then(() => io.store.addUpdate({ incident_id: i.id, author: authorName(req.id), ...r.value }))
        .then((updateId) => (r.value.notify ? announce(io, updateId) : undefined))
        .then(() => redirect(`/admin/incidents/${i.id}?ok=posted`));
    });
  });

const editIncident: PageHandler = (io, req) =>
  withIncident(io, req, (i) =>
    req.form().then((b) => {
      const title = text(b.title, 200);
      if (!title) return manageAgain(io, req, i.id, "Give it a title.");
      return io.store.components().then((comps) =>
        io.store.settings().then((s) => {
          const edit = incidentEdit(i, title, b, comps, s.time_zone);
          if (!edit.ok) return manageAgain(io, req, i.id, edit.error);
          return io.store.editIncident(i.id, edit.value).then(() => redirect(`/admin/incidents/${i.id}?ok=saved`));
        }),
      );
    }),
  );

export const deleteIncident: PageHandler = (io, req) => {
  if (!isAdmin(req)) return forbidden("Deleting");
  return io.store
    .incidentById(idParam(req))
    .then((i) => (i ? io.store.deleteIncident(i.id) : undefined))
    .then(() => redirect("/admin/incidents?ok=deleted"));
};

const editUpdate: PageHandler = (io, req) =>
  io.store.updateById(idParam(req)).then((u) => {
    if (!u) return notFound();
    return req.form().then((b) => {
      const body = text(b.body, 5000);
      return (body ? io.store.editUpdateBody(u.id, body) : Promise.resolve()).then(() => redirect(`/admin/incidents/${u.incident_id}?ok=saved`));
    });
  });

const components = (io: Io, req: PageRequest, error?: string): Promise<Answer> =>
  io
    .all([io.store.groups(), io.store.components(), io.store.monitors(), io.store.recentChecks(30), io.store.settings()])
    .then(([groups, comps, monitors, checks, s]) => ({
      ...componentsView({ s, groups, comps, monitors, checks, error, now: io.now(), flash: flash(req), admin: isAdmin(req) }),
      staff: true,
    }));

const groupIdFrom = (io: Io, v: unknown): Promise<number | null> => {
  const id = posInt(v);
  return id ? io.store.groups().then((groups) => knownGroup(groups, id)) : Promise.resolve(null);
};

const addComponent: PageHandler = (io, req) =>
  req.form().then((b) => {
    const r = componentInput(b);
    if (!r.ok) return components(io, req, r.error);
    return groupIdFrom(io, b.group_id)
      .then((group_id) => io.store.addComponent({ ...r.value, group_id }))
      .then(() => redirect("/admin/components?ok=added"));
  });

const editComponent: PageHandler = (io, req) =>
  withComponent(io, req, (comp) =>
    req.form().then((b) => {
      const r = componentInput(b);
      if (!r.ok) return components(io, req, r.error);
      return groupIdFrom(io, b.group_id)
        .then((group_id) => io.store.editComponent(comp.id, { ...r.value, group_id }))
        .then(() => redirect("/admin/components?ok=saved"));
    }),
  );

const deleteComponent: PageHandler = (io, req) =>
  io.store
    .componentById(idParam(req))
    .then((comp) => (comp ? io.store.deleteComponent(comp.id) : undefined))
    .then(() => redirect("/admin/components?ok=deleted"));

const moveComponent: PageHandler = (io, req) =>
  withComponent(io, req, (comp) =>
    req.form().then((b) => {
      const dir = moveDirection(b.dir);
      return io.store
        .components()
        .then((all) => io.store.reorder("components", move(siblingsOf(all, comp), comp.id, dir)))
        .then(() => redirect("/admin/components"));
    }),
  );

const saveMonitor: PageHandler = (io, req) =>
  withComponent(io, req, (comp) =>
    req.form().then((b) => {
      const r = monitorFrom(b, allowedHosts(io.demo));
      if (!r.ok) return components(io, req, r.error);
      return io.store
        .saveMonitor(comp.id, r.value)
        .then(() => (r.value.paused ? undefined : runChecks(io, comp.id)))
        .then(() => redirect("/admin/components?ok=saved"));
    }),
  );

const deleteMonitor: PageHandler = (io, req) =>
  io.store
    .componentById(idParam(req))
    .then((comp) => (comp ? io.store.deleteMonitor(comp.id) : undefined))
    .then(() => redirect("/admin/components?ok=removed"));

const checkNow: PageHandler = (io, req) => withComponent(io, req, (comp) => runChecks(io, comp.id).then(() => redirect("/admin/components?ok=checked")));

const nameless = (io: Io, req: PageRequest) => components(io, req, "Give the group a name.");

const addGroup: PageHandler = (io, req) =>
  req.form().then((b) => {
    const name = text(b.name, 80);
    if (!name) return nameless(io, req);
    return io.store.addGroup(name).then(() => redirect("/admin/components?ok=added"));
  });

const renameGroup: PageHandler = (io, req) =>
  groupIdFrom(io, idParam(req)).then((id) =>
    req.form().then((b) => {
      const name = text(b.name, 80);
      if (!id) return notFound();
      if (!name) return nameless(io, req);
      return io.store.renameGroup(id, name).then(() => redirect("/admin/components?ok=saved"));
    }),
  );

const deleteGroup: PageHandler = (io, req) =>
  groupIdFrom(io, idParam(req))
    .then((id) => (id ? io.store.deleteGroup(id) : undefined))
    .then(() => redirect("/admin/components?ok=deleted"));

const moveGroup: PageHandler = (io, req) =>
  groupIdFrom(io, idParam(req)).then((id) => {
    if (!id) return notFound();
    return req.form().then((b) => {
      const dir = moveDirection(b.dir);
      return io.store
        .groups()
        .then((groups) => io.store.reorder("component_groups", move(groups.map((g) => g.id), id, dir)))
        .then(() => redirect("/admin/components"));
    });
  });

const subscribers: PageHandler = (io, req) => {
  const { page, limit, offset } = windowOf(req);
  return io
    .all([io.store.settings(), io.store.subscriberCounts(), io.store.subscriberList(limit, offset), io.store.recentEmails(12)])
    .then(([s, counts, list, emails]) => ({ ...subscribersView({ s, counts, list, emails, page, now: io.now(), flash: flash(req), demo: io.demo }), staff: true }));
};

const removeSubscriber: PageHandler = (io, req) => {
  const id = idParam(req);
  return (id ? io.store.removeSubscriber(id) : Promise.resolve()).then(() => redirect("/admin/subscribers?ok=removed"));
};

export const subscribersFile: PageHandler = (io) => {
  if (io.demo) return { text: "Not available in the demo.", status: 403 };
  return io.store.allConfirmed().then((rows) => ({
    content: subscribersCsv(rows),
    type: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="subscribers.csv"' },
  }));
};

const zones = Intl.supportedValuesOf("timeZone");

const settings = (io: Io, req: PageRequest, extra: { error?: string; newKey?: string } = {}): Promise<Answer> =>
  io.all([io.store.settings(), io.store.keys()]).then(([s, keys]) => ({
    ...settingsView({ s, keys, zones, demo: io.demo, uploads: !uploadsBlocked(io.demo, io.localOnly()), base: io.publicUrl(), now: io.now(), flash: flash(req), ...extra }),
    staff: true,
  }));

const saveSettings: PageHandler = (io, req) =>
  req.form().then((b) => {
    const name = text(b.name, 80);
    if (!name) return settings(io, req, { error: "Give the page a name." });
    return io.store.saveSettings(settingsFrom(b, name, io.demo)).then(() => redirect("/admin/settings?ok=saved"));
  });

export const uploadLogo: PageHandler = (io, req) => {
  const r = logoUpload(uploadsBlocked(io.demo, io.localOnly()), req.query("type") ?? "");
  if (!r.ok) return { json: { error: r.error }, status: 400 };
  return io.whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", r.value).then((up) => ({ json: { id: up.id, url: up.url, fields: up.fields } }));
};

const createKey: PageHandler = (io, req) =>
  req
    .form()
    .then((b) => io.store.createKey(keyName(b.name), authorName(req.id)))
    .then((key) => settings(io, req, { newKey: key }));

const revokeKey: PageHandler = (io, req) => io.store.revokeKey(idParam(req)).then(() => redirect("/admin/settings?ok=revoked"));

const adminPaths = ["/admin/subscribers", "/admin/subscribers/*", "/admin/subscribers.csv", "/admin/settings", "/admin/settings/*", "/admin/keys", "/admin/keys/*"];

export const adminRoutes = (app: Hono, on: On) => {
  app.use("/admin/*", on.guard(teamOnly));
  app.use("/admin", on.guard(teamOnly));
  adminPaths.forEach((path) => app.use(path, on.guard(adminOnly)));

  app.get("/admin", on.page(overview));
  app.post("/admin/statuses", on.page(saveStatuses));
  app.get("/admin/incidents", on.page(incidents));
  app.get("/admin/incidents/new", on.page((io, req) => newForm(io, req, {})));
  app.post("/admin/incidents/new", on.page(createIncident));
  app.get("/admin/incidents/:id", on.page(manage));
  app.post("/admin/incidents/:id/updates", on.page(postUpdate));
  app.post("/admin/incidents/:id/edit", on.page(editIncident));
  app.post("/admin/incidents/:id/delete", on.page(deleteIncident));
  app.post("/admin/updates/:id", on.page(editUpdate));
  app.get("/admin/components", on.page((io, req) => components(io, req)));
  app.post("/admin/components", on.page(addComponent));
  app.post("/admin/components/:id", on.page(editComponent));
  app.post("/admin/components/:id/delete", on.page(deleteComponent));
  app.post("/admin/components/:id/move", on.page(moveComponent));
  app.post("/admin/components/:id/monitor", on.page(saveMonitor));
  app.post("/admin/components/:id/monitor/delete", on.page(deleteMonitor));
  app.post("/admin/components/:id/monitor/check", on.page(checkNow));
  app.post("/admin/groups", on.page(addGroup));
  app.post("/admin/groups/:id", on.page(renameGroup));
  app.post("/admin/groups/:id/delete", on.page(deleteGroup));
  app.post("/admin/groups/:id/move", on.page(moveGroup));
  app.get("/admin/subscribers", on.page(subscribers));
  app.post("/admin/subscribers/:id/delete", on.page(removeSubscriber));
  app.get("/admin/subscribers.csv", on.page(subscribersFile));
  app.get("/admin/settings", on.page((io, req) => settings(io, req)));
  app.post("/admin/settings", on.page(saveSettings));
  app.post("/admin/settings/logo", on.page(uploadLogo));
  app.post("/admin/keys", on.page(createKey));
  app.post("/admin/keys/:id/revoke", on.page(revokeKey));
};
