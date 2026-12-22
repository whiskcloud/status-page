//purity:shell
import { Hono, type Context } from "hono";
import * as calls from "./apiCalls.js";
import { endpoints } from "./apijson.js";
import { io } from "./io.js";

type Env = { Variables: { key: string } };
export const api = new Hono<Env>();

const send = (c: Context<Env>, reply: calls.Reply) => c.json(reply.json, reply.status);

const on = (call: calls.ApiCall) => async (c: Context<Env>) =>
  send(c, await call(io, { key: c.get("key"), id: c.req.param("id"), body: () => c.req.json().catch(() => undefined).then((sent) => sent ?? {}) }));

api.use("*", async (c, next) => {
  const key = await calls.authorise(io, (n) => c.req.header(n), c.req.query("token"));
  if (key === undefined) return send(c, calls.keyRequired);
  c.set("key", key);
  c.header("Cache-Control", "no-store");
  await next();
});

api.get("/", (c) => c.json(endpoints));
api.get("/components", on(calls.listComponents));
api.put("/components/:id", on(calls.putComponent));
api.get("/incidents", on(calls.listIncidents));
api.post("/incidents", on(calls.createIncident));
api.post("/incidents/:id/updates", on(calls.createUpdate));
