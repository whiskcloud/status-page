//purity:shell
import type { Context, MiddlewareHandler } from "hono";
import { notFound as missing, type Answer, type Data, type On, type Page, type PageRequest } from "./answers.js";
import { demoOn, hasGuestCookie } from "./demo.js";
import { identity, isGuest, withGuest, type Identity } from "./identity.js";
import { io } from "./io.js";
import { layout } from "./views/layout.js";

export const who = (c: Context): Identity => withGuest(demoOn, identity((n) => c.req.header(n)), hasGuestCookie(c));

const page = async (c: Context, { title, body, staff, status, s }: Page) => {
  const id = who(c);
  const settings = s ?? (await io.store.settings());
  return c.html(layout({ s: settings, id, title, body, staff, demo: { on: demoOn, guest: isGuest(demoOn, id) } }), status ?? 200);
};

const data = (c: Context, answer: Data) => {
  if (answer.json) return c.json(answer.json, answer.status);
  if (answer.text !== undefined) return c.text(answer.text, answer.status);
  return c.body(answer.content, 200, answer.type);
};

export const send = async (c: Context, answer: Answer) => {
  Object.entries(answer.headers ?? {}).forEach(([name, value]) => c.header(name, value));
  if (answer.body) return page(c, answer);
  if (answer.to) return c.redirect(answer.to, 303);
  return data(c, answer as Data);
};

export const notFound = (c: Context) => send(c, missing());

const requestOf = (c: Context): PageRequest => ({
  id: who(c),
  path: c.req.path,
  param: (name) => c.req.param(name),
  query: (name) => c.req.query(name),
  form: () => c.req.parseBody({ all: true }),
});

const guard =
  (check: (req: PageRequest) => Answer | undefined): MiddlewareHandler =>
  async (c, next) => {
    const answer = check(requestOf(c));
    if (answer) return send(c, answer);
    await next();
  };

export const on: On = { page: (handler) => async (c) => send(c, await handler(io, requestOf(c))), guard };
