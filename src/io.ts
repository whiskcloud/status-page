//purity:shell
import { probe } from "./checks.js";
import { demoOn } from "./demo.js";
import type { Io } from "./ports.js";
import * as store from "./store.js";
import { enqueue, localOnly, log, publicUrl, queueAvailable, whiskApi } from "./whisk.js";

export const io: Io = {
  store,
  begin: <T>(fn: Parameters<Io["begin"]>[0]) => store.sql.begin(fn) as Promise<T>,
  all: (started) => Promise.all(started),
  settled: (started) => Promise.allSettled(started),
  pause: () => new Promise((r) => setTimeout(r, 1000)),
  now: () => new Date(),
  demo: demoOn,
  publicUrl,
  localOnly,
  log,
  whiskApi,
  enqueue,
  queueAvailable,
  probe,
};
