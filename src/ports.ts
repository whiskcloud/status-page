import type { Logger } from "pino";
import type { Tx } from "./db.js";
import type { Probe } from "./monitor.js";
import type * as store from "./store.js";

export type Io = {
  readonly store: Omit<typeof store, "sql">;
  readonly begin: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  readonly all: <const T extends readonly unknown[]>(started: T) => Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }>;
  readonly settled: <T>(started: readonly PromiseLike<T>[]) => Promise<PromiseSettledResult<T>[]>;
  readonly pause: () => Promise<unknown>;
  readonly now: () => Date;
  readonly demo: boolean;
  readonly publicUrl: () => string;
  readonly localOnly: () => boolean;
  readonly log: Pick<Logger, "info" | "warn" | "error">;
  readonly whiskApi: <T>(path: string, body?: unknown) => Promise<T>;
  readonly enqueue: (name: string, data: unknown, dedupeKey?: string) => Promise<void>;
  readonly queueAvailable: () => boolean;
  readonly probe: (url: string, keyword: string) => Promise<Probe>;
};

export const oneByOne = <T, R>(items: readonly T[], run: (item: T, index: number) => PromiseLike<R>): Promise<readonly R[]> =>
  items.reduce<Promise<readonly R[]>>((done, item, index) => done.then((before) => run(item, index).then((next) => [...before, next])), Promise.resolve([]));
