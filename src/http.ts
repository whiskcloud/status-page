import type { PageRequest } from "./answers.js";

const flashes: Readonly<Record<string, string>> = {
  saved: "Saved.",
  created: "Created.",
  posted: "Update posted.",
  deleted: "Deleted.",
  added: "Added.",
  removed: "Removed.",
  revoked: "Key turned off.",
  statuses: "Statuses saved.",
  checked: "Checked.",
};
export const flash = (req: Pick<PageRequest, "query">) => flashes[req.query("ok") ?? ""];

export const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\r\n/g, "\n").slice(0, max) : "");
export const posInt = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0;
};
export const idParam = (req: Pick<PageRequest, "param">) => posInt(req.param("id"));

export const many = (v: unknown): readonly string[] => (Array.isArray(v) ? v.map(String) : v === undefined ? [] : [String(v)]);

export const isApiPath = (path: string) => path.startsWith("/api/");

export const fontName = (file: string) => (/^[a-z0-9-]+\.woff2$/.test(file) ? file : undefined);

export const reference = (requestId: string) => requestId.replace(/[^A-Za-z0-9_-]/g, "") || "none";

export const noEndpoint = { error: { code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." } };

export const internalError = (ref: string) => ({ error: { code: "INTERNAL", message: "Something went wrong.", fix: `Try again. If it keeps happening, quote ${ref}.` } });

export const errorPage = (ref: string) =>
  `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Something went wrong</title><body style="font-family:system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>Something went wrong</h1><p>Try again in a moment. Reference: ${ref}</p><p><a href="/">Current status</a></p></body>`;

export const forceAfterMs = (graceSeconds: string | undefined) => (Number(graceSeconds ?? 28) - 2) * 1000;
