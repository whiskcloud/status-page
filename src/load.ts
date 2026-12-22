//purity:shell
import { historyStart, pageModel } from "./pagemodel.js";
import * as store from "./store.js";

export const loadPage = async (now = new Date()) => {
  const s = await store.settings();
  const from = historyStart(now, s.time_zone);
  const [groups, comps, incidents, changes] = await Promise.all([store.groups(), store.components(), store.incidentsSince(from), store.changesSince(from)]);
  const updates = await store.updatesFor(incidents.map((i) => i.id));
  return pageModel({ s, now, groups, comps, incidents, changes, updates });
};

export type Loaded = Awaited<ReturnType<typeof loadPage>>;
