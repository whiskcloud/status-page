export type ApiError = { code: string; message: string; fix?: string };

export const methodFor = (body: unknown) => (body === undefined ? "GET" : "POST");

export const apiRequest = (method: string, body: unknown, token: string) => ({
  method,
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const apiFailure = (status: number, json: { error?: ApiError }) => ({ message: json.error?.message ?? `Whisk API ${status}`, error: json.error });

export const queueReady = (url: string | undefined, token: string | undefined, whiskEnv: string | undefined) => !!url && !!token && !(whiskEnv ?? "").startsWith("preview:");

export const publicUrlFrom = (url: string | undefined, port: string | undefined) => (url ?? `http://localhost:${port ?? 8080}`).replace(/\/$/, "");

export const localReply = (path: string, body: unknown, method: string) => {
  if (path !== "/email/send")
    return { ok: false as const, message: `${method} ${path} needs Whisk`, error: { code: "LOCAL_RUN", message: "This needs the app running on Whisk.", fix: "Deploy it with whisk deploy." } };
  const b = (body ?? {}) as { to?: string; subject?: string };
  return { ok: true as const, unsent: { to: b.to, subject: b.subject }, value: { id: "local" } };
};
