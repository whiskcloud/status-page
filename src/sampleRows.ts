import { oneByOne } from "./ports.js";
import { impliedChanges, incidentAsOf, sampleChecks, type Sample, type SampleCheck, type SampleComponent, type SampleIncident, type SampleMonitor } from "./sample.js";
import type { Status } from "./model.js";

export type SampleWrites = Readonly<{
  nameSettings: (name: string, websiteUrl: string) => PromiseLike<unknown>;
  insertGroup: (name: string, position: number) => PromiseLike<number>;
  insertComponent: (c: SampleComponent, groupId: number | null, position: number, created: Date) => PromiseLike<number>;
  insertIncident: (i: SampleIncident, asOf: ReturnType<typeof incidentAsOf>) => PromiseLike<number>;
  linkComponent: (incidentId: number, componentId: number) => PromiseLike<unknown>;
  insertUpdate: (incidentId: number, u: ReturnType<typeof incidentAsOf>["updates"][number]) => PromiseLike<unknown>;
  changeStatus: (componentId: number, status: Status, at: Date) => PromiseLike<unknown>;
  insertMonitor: (componentId: number, m: SampleMonitor, now: Date, since: Date) => PromiseLike<unknown>;
  insertChecks: (componentId: number, checks: readonly SampleCheck[]) => PromiseLike<unknown>;
  insertSubscriber: (email: string, at: Date) => PromiseLike<unknown>;
}>;

type Ids = ReadonlyMap<string, number>;

const writeIncident = (w: SampleWrites, ids: Ids, i: SampleIncident, now: Date) => {
  const asOf = incidentAsOf(i, now);
  return w.insertIncident(i, asOf).then((id) =>
    oneByOne(i.components, (key) => w.linkComponent(id, ids.get(key)!))
      .then(() => oneByOne(asOf.updates, (u) => w.insertUpdate(id, u)))
      .then(() => oneByOne(impliedChanges(i, now), (c) => w.changeStatus(ids.get(c.key)!, c.status, c.at))),
  );
};

const writeMonitors = (w: SampleWrites, ids: Ids, s: Sample, now: Date) =>
  oneByOne(s.monitors, (m, n) => {
    const id = ids.get(m.key)!;
    return w.insertMonitor(id, m, now, s.created).then(() => w.insertChecks(id, sampleChecks(now, n)));
  });

const writeComponents = (w: SampleWrites, s: Sample): Promise<Ids> =>
  oneByOne(s.groups, (name, i) => w.insertGroup(name, i + 1).then((id) => [name, id] as const)).then((groups) => {
    const groupIds = new Map(groups);
    return oneByOne(s.components, (c, i) => w.insertComponent(c, groupIds.get(c.group ?? "") ?? null, i + 1, s.created).then((id) => [c.key, id] as const)).then(
      (components) => new Map(components),
    );
  });

export const writeRows = (w: SampleWrites, s: Sample, now: Date): PromiseLike<unknown> =>
  w
    .nameSettings(s.name, s.website_url)
    .then(() => writeComponents(w, s))
    .then((ids) =>
      oneByOne(s.incidents, (i) => writeIncident(w, ids, i, now))
        .then(() => writeMonitors(w, ids, s, now))
        .then(() => oneByOne(s.subscribers, (email) => w.insertSubscriber(email, s.created))),
    );
