//purity:shell
import { Inngest } from "inngest";
import pino from "pino";

export const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
};

export const log = pino({ level: process.env.LOG_LEVEL ?? "info", base: { app: process.env.WHISK_APP_NAME } });

const appApi = (path: string) => env("WHISK_QUEUE_URL").replace(/\/events$/, "") + path;

export type ApiError = { code: string; message: string; fix?: string };

class WhiskError extends Error {
  constructor(
    message: string,
    readonly api?: ApiError,
  ) {
    super(message);
  }
}

export const whiskApi = async <T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> => {
  const local = localOnly();
  if (local) return (await localApi(path, body, method)) as T;
  const res = await fetch(appApi(path), {
    method,
    signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: ApiError };
  if (!res.ok) throw new WhiskError(json.error?.message ?? `Whisk API ${res.status}`, json.error);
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

export const isPreview = () => (process.env.WHISK_ENV ?? "").startsWith("preview:");
export const queueAvailable = () => !!process.env.WHISK_QUEUE_URL && !!process.env.WHISK_SERVICE_TOKEN && !isPreview();

export const enqueue = async (name: string, data: unknown, dedupeKey?: string): Promise<void> => {
  const res = await fetch(env("WHISK_QUEUE_URL"), {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: JSON.stringify({ name, data, dedupe_key: dedupeKey }),
  });
  if (!res.ok) throw new Error(`enqueue ${name}: ${res.status} ${await res.text()}`);
};

export const publicUrl = () => (process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`).replace(/\/$/, "");

export const localOnly = () => !process.env.WHISK_QUEUE_URL;

const isEmailSend = (path: string) => path === "/email/send";

const localApi = async (path: string, body: unknown, method: string): Promise<unknown> => {
  const email = isEmailSend(path);
  if (email) {
    const b = (body ?? {}) as { to?: string; subject?: string };
    log.info({ to: b.to, subject: b.subject }, "local run: email not sent");
    return { id: "local" };
  }
  throw new WhiskError(`${method} ${path} needs Whisk`, { code: "LOCAL_RUN", message: "This needs the app running on Whisk.", fix: "Deploy it with whisk deploy." });
};
