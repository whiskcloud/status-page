import type { Tx } from "./db.js";
import { inBatches } from "./batches.js";
import type { Incident } from "./model.js";
import { announceable, checkPlan, dueMonitors, failures, type Monitor, type Probe } from "./monitor.js";
import { announce } from "./notify.js";
import { oneByOne, type Io } from "./ports.js";

const AT_ONCE = 8;

type Seen = Readonly<{ probe: Probe; monitor: Monitor; names: ReadonlyMap<number, string>; incidents: readonly Incident[]; now: Date }>;

const carryOut = (io: Io, tx: Tx, plan: NonNullable<ReturnType<typeof checkPlan>>, now: Date): Promise<number[]> =>
  io.store
    .insertCheck(tx, plan.id, now, plan.check)
    .then(() => (plan.open ? io.store.insertIncident(tx, plan.open) : null))
    .then((opened) =>
      (plan.resolve ? io.store.insertUpdate(tx, plan.resolve) : Promise.resolve(null)).then((resolved) =>
        io.store
          .setStatuses(tx, plan.statuses)
          .then(() => io.store.saveMonitorState(tx, plan.id, { ...plan.monitor, incident_id: opened?.id ?? plan.monitor.incident_id }))
          .then(() => {
            if (plan.changed) io.log.info(plan.changed, "monitor changed its mind");
            return announceable([opened?.update_id, resolved]);
          }),
      ),
    );

export const record = (io: Io, tx: Tx, { probe, monitor, names, incidents, now }: Seen): Promise<number[]> =>
  io.store.lockMonitor(tx, monitor.component_id).then((row) => {
    const plan = checkPlan(probe, row, monitor, incidents, names, now);
    return plan ? carryOut(io, tx, plan, now) : [];
  });

const check = (io: Io, monitor: Monitor, names: ReadonlyMap<number, string>, incidents: readonly Incident[]) =>
  io
    .probe(monitor.url, monitor.keyword)
    .then((probe) => {
      const now = io.now();
      return io.begin((tx) => record(io, tx, { probe, monitor, names, incidents, now }));
    })
    .then((announced) => oneByOne(announced, (update) => announce(io, update)));

export const runChecks = (io: Io, only?: number): Promise<number> =>
  io.all([io.store.monitors(), io.store.components(), io.store.incidentsSince(io.now())]).then(([all, comps, incidents]) => {
    const due = dueMonitors(all, only);
    const names = new Map(comps.map((c) => [c.id, c.name]));
    return oneByOne(inBatches(due, AT_ONCE), (batch) =>
      io
        .settled(batch.map((m) => check(io, m, names, incidents)))
        .then((results) => failures(batch, results).forEach((f) => io.log.error(f, "monitor check failed"))),
    ).then(() => due.length);
  });
