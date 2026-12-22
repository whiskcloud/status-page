import { currentState, isStatus, statusLabel, type Component, type Incident } from "./model.js";

export const apiKeyFrom = (key: string) => (key.startsWith("sp_") ? key : undefined);

export const componentJson = (c: Component) => ({ id: c.id, name: c.name, description: c.description, group_id: c.group_id, status: c.status, status_label: statusLabel[c.status] });

export const incidentJson = (i: Incident, now: Date) => ({
  id: i.id,
  kind: i.kind,
  title: i.title,
  state: currentState(i, now),
  impact: i.impact,
  component_ids: i.component_ids,
  starts_at: i.starts_at,
  ends_at: i.ends_at,
  resolved_at: i.resolved_at,
  created_at: i.created_at,
});

export const formFieldsFrom = (b: Record<string, unknown>) => {
  const ids = Array.isArray(b.component_ids) ? b.component_ids.map(Number) : [];
  const status = isStatus(b.status) ? b.status : undefined;
  return {
    ...b,
    component: ids.map(String),
    notify: b.notify === false ? "off" : "on",
    ...Object.fromEntries(ids.map((id) => [`status_${id}`, status ?? (isStatus((b.statuses as Record<string, unknown> | undefined)?.[id]) ? (b.statuses as Record<string, unknown>)[id] : undefined)])),
  };
};

export const endpoints = {
  endpoints: [
    "GET /api/v1/components",
    "PUT /api/v1/components/:id {status: operational|degraded|partial|major}",
    "GET /api/v1/incidents",
    "POST /api/v1/incidents {title, body, state?, component_ids?, status?, notify?}",
    "POST /api/v1/incidents/:id/updates {state, body, status?, notify?}",
  ],
};

export const statusFrom = (b: Readonly<{ status?: unknown }>) => (isStatus(b.status) ? b.status : undefined);
