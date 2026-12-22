//purity:shell
import { BATCH } from "./batches.js";
import { demoOn } from "./demo.js";
import { confirmEmail, fromHeader, updateEmail, type Mail } from "./emails.js";
import { formatWhen, stateLabel } from "./model.js";
import * as store from "./store.js";
import { enqueue, log, publicUrl, queueAvailable, whiskApi } from "./whisk.js";

const deliver = async (s: store.Settings, m: Mail): Promise<"sent" | "demo"> => {
  if (demoOn) return "demo";
  await whiskApi("/email/send", { to: m.to, subject: m.subject, html: m.html, text: m.text, from: fromHeader(s) });
  return "sent";
};

export const sendConfirmation = async (sub: store.Subscriber) => {
  const s = await store.settings();
  const m = await confirmEmail(s, { to: sub.email, link: `${publicUrl()}/subscribe/confirm/${sub.token}` });
  try {
    const status = await deliver(s, m);
    await store.recordEmail({ kind: "confirm", to_email: m.to, subject: m.subject, status });
    return status;
  } catch (err) {
    await store.recordEmail({ kind: "confirm", to_email: m.to, subject: m.subject, status: "failed", error: String((err as Error).message ?? err) });
    throw err;
  }
};

export const queueUpdate = async (updateId: number) => {
  const u = await store.updateById(updateId);
  const i = u && (await store.incidentById(u.incident_id));
  if (!u || !i || !u.notify) return 0;
  const s = await store.settings();
  return store.queueUpdateEmails(updateId, `[${s.name}] ${stateLabel[u.state]}: ${i.title}`);
};

export const sendBatch = async (updateId: number) => {
  const u = await store.updateById(updateId);
  const i = u && (await store.incidentById(u.incident_id));
  if (!u || !i) return 0;
  const [s, comps, rows] = await Promise.all([store.settings(), store.components(), store.pendingEmails(updateId, BATCH)]);
  const names = comps.filter((c) => i.component_ids.includes(c.id)).map((c) => c.name);
  const when = (d: Date) => formatWhen(d, s.time_zone, new Date());
  for (const r of rows) {
    const m = await updateEmail(s, {
      to: r.to_email,
      incident: i,
      update: u,
      components: names,
      when,
      link: `${publicUrl()}/incidents/${i.id}`,
      unsubscribe: `${publicUrl()}/unsubscribe/${r.token ?? ""}`,
    });
    try {
      await store.markEmail(r.id, await deliver(s, m));
    } catch (err) {
      await store.markEmail(r.id, "failed", String((err as Error).message ?? err));
    }
  }
  return rows.length;
};

const pause = () => new Promise((r) => setTimeout(r, 1000));

const drain = async (updateId: number): Promise<void> => {
  const sent = await sendBatch(updateId);
  if (!sent) return;
  await pause();
  return drain(updateId);
};

const sendInBackground = (updateId: number) =>
  void queueUpdate(updateId)
    .then(() => drain(updateId))
    .catch((err) => log.error({ err: String(err), update_id: updateId }, "could not send update emails"));

export const announce = async (updateId: number) => {
  try {
    const queued = queueAvailable();
    if (queued) {
      await enqueue("update.posted", { update_id: updateId }, `update-${updateId}`);
      return;
    }
  } catch (err) {
    log.warn({ err: String(err), update_id: updateId }, "queue refused the event; sending in the background");
  }
  sendInBackground(updateId);
};
