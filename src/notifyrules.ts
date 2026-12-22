import { stateLabel, type Component, type Incident, type Update } from "./model.js";

export const errorText = (err: unknown) => String((err as Error).message ?? err);

export const queuedSubject = (name: string, u: Update, i: Incident) => `[${name}] ${stateLabel[u.state]}: ${i.title}`;

export const affected = (comps: readonly Component[], i: Incident) => comps.filter((c) => i.component_ids.includes(c.id)).map((c) => c.name);

export const updateLinks = (base: string, incidentId: number, token: string | null) => ({ link: `${base}/incidents/${incidentId}`, unsubscribe: `${base}/unsubscribe/${token ?? ""}` });

export const joined = (u: (Update & { notify: boolean }) | undefined, i: Incident | undefined) => (u && i ? { u, i } : undefined);
