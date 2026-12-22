export const grouped = <R, K, V>(rows: readonly R[], keyOf: (r: R) => K, valueOf: (r: R) => V): ReadonlyMap<K, readonly V[]> =>
  new Map([...new Set(rows.map(keyOf))].map((key) => [key, rows.filter((r) => keyOf(r) === key).map(valueOf)]));

export const countsByStatus = (rows: readonly Readonly<{ status: string; n: number }>[]): Readonly<Record<string, number>> => Object.fromEntries(rows.map((r) => [r.status, r.n]));

export const resolvedAt = (state: string, now: Date) => (state === "resolved" ? now : null);

export const sentAt = (status: string, now: Date) => (status === "sent" ? now : null);

export const incidentComponentRows = (incidentId: number, componentIds: readonly number[]) => componentIds.map((component_id) => ({ incident_id: incidentId, component_id }));

export const totalsByUpdate = (rows: readonly Readonly<{ update_id: number; status: string; n: number }>[]) =>
  new Map([...grouped(rows, (r) => r.update_id, (r) => r)].map(([id, mine]) => [id, countsByStatus(mine)]));
