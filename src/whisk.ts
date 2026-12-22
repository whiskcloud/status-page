//purity:shell
import { Inngest } from "inngest";
import pino from "pino";
import { apiFailure, apiRequest, localReply, methodFor, publicUrlFrom, queueReady, type ApiError } from "./whiskrules.js";

export type { ApiError };

export const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
};

export const log = pino({ level: process.env.LOG_LEVEL ?? "info", base: { app: process.env.WHISK_APP_NAME } });

const appApi = (path: string) => env("WHISK_QUEUE_URL").replace(/\/events$/, "") + path;

class WhiskError extends Error {
  constructor(
    message: string,
    readonly api?: ApiError,
  ) {
    super(message);
  }
}

export const whiskApi = async <T>(path: string, body?: unknown, method = methodFor(body)): Promise<T> => {
  const local = localOnly();
  if (local) return (await localApi(path, body, method)) as T;
  const res = await fetch(appApi(path), { ...apiRequest(method, body, env("WHISK_SERVICE_TOKEN")), signal: AbortSignal.timeout(15_000) });
  const json = (await res.json().catch(() => ({}))) as { error?: ApiError };
  if (!res.ok) {
    const failure = apiFailure(res.status, json);
    throw new WhiskError(failure.message, failure.error);
  }
  return json as T;
};

export const inngest = new Inngest({
  id: process.env.WHISK_APP_NAME ?? "status",
  eventKey: process.env.WHISK_INNGEST_EVENT_KEY,
  signingKey: process.env.WHISK_INNGEST_SIGNING_KEY,
  baseUrl: process.env.WHISK_INNGEST_URL,
  isDev: process.env.WHISK_DEV === "1",
  logger: log,
});

export const queueAvailable = () => queueReady(process.env.WHISK_QUEUE_URL, process.env.WHISK_SERVICE_TOKEN, process.env.WHISK_ENV);

export const enqueue = async (name: string, data: unknown, dedupeKey?: string): Promise<void> => {
  const res = await fetch(env("WHISK_QUEUE_URL"), {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: JSON.stringify({ name, data, dedupe_key: dedupeKey }),
  });
  if (!res.ok) throw new Error(`enqueue ${name}: ${res.status} ${await res.text()}`);
};

export const publicUrl = () => publicUrlFrom(process.env.WHISK_PUBLIC_URL, process.env.PORT);

export const localOnly = () => !process.env.WHISK_QUEUE_URL;

const localApi = async (path: string, body: unknown, method: string): Promise<unknown> => {
  const reply = localReply(path, body, method);
  if (!reply.ok) throw new WhiskError(reply.message, reply.error);
  log.info(reply.unsent, "local run: email not sent");
  return reply.value;
};
