import { BATCH } from "./batches.js";
import { confirmEmail, fromHeader, updateEmail, type Mail } from "./emails.js";
import { formatWhen, type Component, type Incident, type Update } from "./model.js";
import { affected, errorText, joined, queuedSubject, updateLinks } from "./notifyrules.js";
import { oneByOne, type Io } from "./ports.js";
import type * as store from "./store.js";

const deliver = (io: Io, s: store.Settings, m: Mail): Promise<"sent" | "demo"> => {
  if (io.demo) return Promise.resolve("demo");
  return io.whiskApi("/email/send", { to: m.to, subject: m.subject, html: m.html, text: m.text, from: fromHeader(s) }).then(() => "sent");
};

const recordConfirmation = (io: Io, s: store.Settings, m: Mail) => {
  const sent = { kind: "confirm", to_email: m.to, subject: m.subject };
  return deliver(io, s, m)
    .then((status) => io.store.recordEmail({ ...sent, status }).then(() => status))
    .catch((err: unknown) => io.store.recordEmail({ ...sent, status: "failed", error: errorText(err) }).then(() => Promise.reject(err)));
};

export const sendConfirmation = (io: Io, sub: store.Subscriber) =>
  io.store.settings().then((s) =>
    confirmEmail(s, { to: sub.email, link: `${io.publicUrl()}/subscribe/confirm/${sub.token}` }).then((m) => recordConfirmation(io, s, m)),
  );

const updateWithIncident = (io: Io, updateId: number) =>
  io.store.updateById(updateId).then((u) => (u ? io.store.incidentById(u.incident_id) : Promise.resolve(undefined)).then((i) => joined(u, i)));

export const queueUpdate = (io: Io, updateId: number): Promise<number> =>
  updateWithIncident(io, updateId).then((known) => {
    if (!known) return 0;
    if (!known.u.notify) return 0;
    return io.store.settings().then((s) => io.store.queueUpdateEmails(updateId, queuedSubject(s.name, known.u, known.i)));
  });

type PendingEmail = Awaited<ReturnType<Io["store"]["pendingEmails"]>>[number];
type Sending = Readonly<{ s: store.Settings; u: Update; i: Incident; comps: readonly Component[] }>;

const sendOne = (io: Io, { s, u, i, comps }: Sending, r: PendingEmail) =>
  updateEmail(s, {
    to: r.to_email,
    incident: i,
    update: u,
    components: affected(comps, i),
    when: (d: Date) => formatWhen(d, s.time_zone, io.now()),
    ...updateLinks(io.publicUrl(), i.id, r.token),
  }).then((m) =>
    deliver(io, s, m)
      .then((status) => io.store.markEmail(r.id, status))
      .catch((err: unknown) => io.store.markEmail(r.id, "failed", errorText(err))),
  );

export const sendBatch = (io: Io, updateId: number): Promise<number> =>
  updateWithIncident(io, updateId).then((known) => {
    if (!known) return 0;
    return io
      .all([io.store.settings(), io.store.components(), io.store.pendingEmails(updateId, BATCH)])
      .then(([s, comps, rows]) => oneByOne(rows, (r) => sendOne(io, { ...known, s, comps }, r)).then(() => rows.length));
  });

const drain = (io: Io, updateId: number): Promise<void> =>
  sendBatch(io, updateId).then((sent) => (sent ? io.pause().then(() => drain(io, updateId)) : undefined));

const sendInBackground = (io: Io, updateId: number) =>
  void queueUpdate(io, updateId)
    .then(() => drain(io, updateId))
    .catch((err) => io.log.error({ err: String(err), update_id: updateId }, "could not send update emails"));

export const announce = (io: Io, updateId: number): Promise<void> => {
  if (!io.queueAvailable()) {
    sendInBackground(io, updateId);
    return Promise.resolve();
  }
  return io.enqueue("update.posted", { update_id: updateId }, `update-${updateId}`).catch((err: unknown) => {
    io.log.warn({ err: String(err), update_id: updateId }, "queue refused the event; sending in the background");
    sendInBackground(io, updateId);
  });
};
