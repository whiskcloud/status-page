import { apiKeyFrom, componentJson, formFieldsFrom, incidentJson, statusFrom } from "./apijson.js";
import { newIncident, newUpdate } from "./forms.js";
import { posInt } from "./http.js";
import { keyFrom } from "./model.js";
import { announce } from "./notify.js";
import type { Io } from "./ports.js";

export type ApiRequest = {
  readonly key: string;
  readonly id: string | undefined;
  readonly body: () => Promise<unknown>;
};

export type Reply = { readonly status?: 201 | 400 | 401 | 404; readonly json: object };
export type ApiCall = (io: Io, req: ApiRequest) => Promise<Reply>;

const refused = (status: 400 | 401 | 404, code: string, message: string, fix: string): Reply => ({ status, json: { error: { code, message, fix } } });

export const keyRequired = refused(401, "KEY_REQUIRED", "This needs an API key.", "Make one under Manage > Settings > API keys and send it as Authorization: Bearer <key>.");

export const authorise = (io: Io, header: (name: string) => string | undefined, token: string | undefined): Promise<string | undefined> => {
  const key = apiKeyFrom(keyFrom(header, token));
  return (key ? io.store.keyFor(key) : Promise.resolve(undefined)).then((found) => found?.name);
};

const fields = (req: ApiRequest) => req.body().then((raw) => formFieldsFrom(raw as Record<string, unknown>));
const incidentOut = (io: Io, id: number) => io.store.incidentById(id).then((i) => incidentJson(i!, io.now()));

export const listComponents: ApiCall = (io) => io.store.components().then((comps) => ({ json: { components: comps.map(componentJson) } }));

export const putComponent: ApiCall = (io, req) =>
  io.store.componentById(posInt(req.id)).then((comp) => {
    if (!comp) return refused(404, "NOT_FOUND", "There is no such component.", "GET /api/v1/components lists them.");
    return req.body().then((b) => {
      const status = statusFrom(b as { status?: unknown });
      if (!status) return refused(400, "INVALID_STATUS", "status must be operational, degraded, partial or major.", 'Send {"status": "major"}.');
      return io.begin((tx) => io.store.setStatuses(tx, new Map([[comp.id, status]]))).then(() => ({ json: { component: componentJson({ ...comp, status }) } }));
    });
  });

export const listIncidents: ApiCall = (io) => {
  const now = io.now();
  return io.store.incidentPage(50, 0).then((rows) => ({ json: { incidents: rows.map((i) => incidentJson(i, now)) } }));
};

export const createIncident: ApiCall = (io, req) =>
  io.all([io.store.settings(), io.store.components()]).then(([s, comps]) =>
    fields(req).then((b) => {
      const r = newIncident(b, "incident", comps, s.time_zone, io.now());
      if (!r.ok) return refused(400, "INVALID_INCIDENT", r.error, 'Send {"title": "...", "body": "...", "component_ids": [1], "status": "major"}.');
      return io.store.createIncident({ ...r.value, author: `API: ${req.key}` }).then(({ id, update_id }) =>
        (r.value.notify ? announce(io, update_id) : Promise.resolve())
          .then(() => incidentOut(io, id))
          .then((incident) => ({ json: { incident }, status: 201 })),
      );
    }),
  );

export const createUpdate: ApiCall = (io, req) =>
  io.store.incidentById(posInt(req.id)).then((i) => {
    if (!i) return refused(404, "NOT_FOUND", "There is no such incident.", "GET /api/v1/incidents lists them.");
    return fields(req).then((b) => {
      const r = newUpdate(b, i, io.now());
      if (!r.ok) return refused(400, "INVALID_UPDATE", r.error, 'Send {"state": "resolved", "body": "..."}.');
      return io.store.addUpdate({ incident_id: i.id, author: `API: ${req.key}`, ...r.value }).then((update_id) =>
        (r.value.notify ? announce(io, update_id) : Promise.resolve())
          .then(() => incidentOut(io, i.id))
          .then((incident) => ({ json: { incident, update_id }, status: 201 })),
      );
    });
  });
