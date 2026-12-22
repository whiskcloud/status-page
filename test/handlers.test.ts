import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page, PageRequest } from "../src/answers.js";
import type { Identity } from "../src/identity.js";
import { record } from "../src/monitorRun.js";
import type { Io } from "../src/ports.js";
import { subscribe } from "../src/routes/public.js";
import { deleteIncident, subscribersFile } from "../src/routes/admin.js";

const member: Identity = { audience: "team", groups: [], roles: ["member"], requestId: "r" };

const fake = (store: Partial<Record<keyof Io["store"], (...args: never[]) => unknown>>, demo = false) => {
  const calls: string[] = [];
  const logged = Object.fromEntries(
    Object.entries(store).map(([name, run]) => [name, (...args: never[]) => (calls.push(name), Promise.resolve(run!(...args)))]),
  );
  return { calls, io: { store: logged, demo } as unknown as Io };
};

const request = (form: Record<string, unknown> = {}, id: Identity = member): PageRequest => ({
  id,
  path: "/",
  param: () => "1",
  query: () => undefined,
  form: () => Promise.resolve(form),
});

test("a member who is not an admin deletes nothing", async () => {
  const { io, calls } = fake({ incidentById: () => ({ id: 1 }), deleteIncident: () => undefined });
  const answer = await deleteIncident(io, request());
  assert.equal((answer as Page).title, "Not allowed");
  assert.deepEqual(calls, []);
});

test("the demo never hands out the subscriber list", async () => {
  const { io, calls } = fake({ allConfirmed: () => [] }, true);
  const answer = await subscribersFile(io, request());
  assert.equal((answer as Page).status, 403);
  assert.deepEqual(calls, []);
});

test("someone already subscribed is sent no second confirmation", async () => {
  const { io, calls } = fake({
    settings: () => ({ name: "Larder", accent: "", logo_upload: null }),
    subscribe: () => ({ id: 1, email: "lee@example.com", token: "t", confirmed_at: new Date() }),
    recordEmail: () => 1,
  });
  const answer = await subscribe(io, request({ email: "lee@example.com" }));
  assert.match(String(await answer.body), /already subscribed/);
  assert.deepEqual(calls, ["settings", "subscribe"]);
});

test("a check writes nothing when its monitor is gone", async () => {
  const { io, calls } = fake({ lockMonitor: () => undefined, insertCheck: () => undefined, setStatuses: () => undefined });
  const monitor = { component_id: 1, url: "https://example.com" } as Parameters<typeof record>[2]["monitor"];
  const announced = await record(io, {} as Parameters<typeof record>[1], { probe: { status: 200, ms: 1, body: "" }, monitor, names: new Map(), incidents: [], now: new Date() });
  assert.deepEqual(announced, []);
  assert.deepEqual(calls, ["lockMonitor"]);
});
