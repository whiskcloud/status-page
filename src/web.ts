//purity:shell
import type { Context } from "hono";
import { demoOn, hasGuestCookie } from "./demo.js";
import { identity, isGuest, withGuest, type Identity } from "./identity.js";
import * as store from "./store.js";
import { layout, type Html } from "./views/layout.js";
import { message } from "./views/public.js";

export const who = (c: Context): Identity => withGuest(demoOn, identity((n) => c.req.header(n)), hasGuestCookie(c));

export const render = async (c: Context, title: string, body: Html, opts: { staff?: boolean; status?: 200 | 400 | 403 | 404 | 502; s?: store.Settings } = {}) => {
  const id = who(c);
  const s = opts.s ?? (await store.settings());
  return c.html(layout({ s, id, title, body, staff: opts.staff, demo: { on: demoOn, guest: isGuest(demoOn, id) } }), opts.status ?? 200);
};

export const notFound = (c: Context) => render(c, "Not found", message("Not found"), { status: 404 });
