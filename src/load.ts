import { historyStart, pageModel } from "./pagemodel.js";
import type { Io } from "./ports.js";

export const loadPage = (io: Io) => {
  const now = io.now();
  return io.store.settings().then((s) => {
    const from = historyStart(now, s.time_zone);
    return io
      .all([io.store.groups(), io.store.components(), io.store.incidentsSince(from), io.store.changesSince(from)])
      .then(([groups, comps, incidents, changes]) =>
        io.store.updatesFor(incidents.map((i) => i.id)).then((updates) => pageModel({ s, now, groups, comps, incidents, changes, updates })),
      );
  });
};

export type { Loaded } from "./pagemodel.js";
