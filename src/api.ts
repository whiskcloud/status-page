//purity:shell
import { Hono, type Context } from "hono";
import { newIncident, newUpdate } from "./forms.js";
import { apiKeyFrom, componentJson, endpoints, formFieldsFrom, incidentJson, statusFrom } from "./apijson.js";
import { keyFrom } from "./model.js";
import { announce } from "./notify.js";
import * as store from "./store.js";

type Env = { Variables: { key: string } };
export const api = new Hono<Env>();

const err = (c: Context, status: 400 | 401 | 404, code: string, message: string, fix: string) => c.json({ error: { code, message, fix } }, status);

api.use("*", async (c, next) => {
  const key = apiKeyFrom(keyFrom((n) => c.req.header(n), c.req.query("token")));
  const found = key ? await store.keyFor(key) : undefined;
  if (!found) return err(c, 401, "KEY_REQUIRED", "This needs an API key.", "Make one under Manage > Settings > API keys and send it as Authorization: Bearer <key>.");
  c.set("key", found.name);
  c.header("Cache-Control", "no-store");
  await next();
});

const fields = async (c: Context) => formFieldsFrom((await c.req.json().catch(() => ({}))) as Record<string, unknown>);

api.get("/", (c) => c.json(endpoints));

api.get("/components", async (c) => c.json({ components: (await store.components()).map(componentJson) }));

api.put("/components/:id", async (c) => {
  const comp = await store.componentById(Number(c.req.param("id")) || 0);
  if (!comp) return err(c, 404, "NOT_FOUND", "There is no such component.", "GET /api/v1/components lists them.");
  const b = (await c.req.json().catch(() => ({}))) as { status?: unknown };
  const status = statusFrom(b);
  if (!status) return err(c, 400, "INVALID_STATUS", "status must be operational, degraded, partial or major.", "Send {\"status\": \"major\"}.");
  await store.sql.begin((tx) => store.setStatuses(tx, new Map([[comp.id, status]])));
  return c.json({ component: componentJson({ ...comp, status }) });
});

api.get("/incidents", async (c) => {
  const now = new Date();
  return c.json({ incidents: (await store.incidentPage(50, 0)).map((i) => incidentJson(i, now)) });
});

api.post("/incidents", async (c) => {
  const [s, comps] = await Promise.all([store.settings(), store.components()]);
  const r = newIncident(await fields(c), "incident", comps, s.time_zone, new Date());
  if (!r.ok) return err(c, 400, "INVALID_INCIDENT", r.error, "Send {\"title\": \"...\", \"body\": \"...\", \"component_ids\": [1], \"status\": \"major\"}.");
  const { id, update_id } = await store.createIncident({ ...r.value, author: `API: ${c.get("key")}` });
  if (r.value.notify) await announce(update_id);
  return c.json({ incident: incidentJson((await store.incidentById(id))!, new Date()) }, 201);
});

api.post("/incidents/:id/updates", async (c) => {
  const i = await store.incidentById(Number(c.req.param("id")) || 0);
  if (!i) return err(c, 404, "NOT_FOUND", "There is no such incident.", "GET /api/v1/incidents lists them.");
  const r = newUpdate(await fields(c), i, new Date());
  if (!r.ok) return err(c, 400, "INVALID_UPDATE", r.error, "Send {\"state\": \"resolved\", \"body\": \"...\"}.");
  const id = await store.addUpdate({ incident_id: i.id, author: `API: ${c.get("key")}`, ...r.value });
  if (r.value.notify) await announce(id);
  return c.json({ incident: incidentJson((await store.incidentById(i.id))!, new Date()), update_id: id }, 201);
});

