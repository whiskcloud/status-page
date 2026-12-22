import type { MiddlewareHandler, Context } from "hono";
import type { Identity } from "./identity.js";
import type { Io } from "./ports.js";
import type { Settings } from "./store.js";
import type { Html } from "./views/layout.js";
import { message } from "./views/public.js";

type Not<K extends string> = { readonly [k in K]?: undefined };
type Headers = Readonly<{ headers?: Readonly<Record<string, string>> }>;

export type Page = Headers &
  Not<"to" | "json" | "text" | "content"> & {
    readonly title: string;
    readonly body: Html;
    readonly s?: Settings;
    readonly staff?: boolean;
    readonly status?: 200 | 400 | 403 | 404 | 502;
  };

export type Data = Headers &
  Not<"to" | "body"> &
  (
    | (Not<"text" | "content"> & { readonly json: object; readonly status?: 400 | 403 })
    | (Not<"json" | "content"> & { readonly text: string; readonly status: 403 })
    | (Not<"json" | "text"> & { readonly content: string; readonly type: Readonly<Record<string, string>> })
  );

export type Answer = Page | (Headers & Not<"body" | "json" | "text" | "content"> & { readonly to: string }) | Data;

export type PageRequest = {
  readonly id: Identity;
  readonly path: string;
  readonly param: (name: string) => string | undefined;
  readonly query: (name: string) => string | undefined;
  readonly form: () => Promise<Record<string, unknown>>;
};

export type PageHandler = (io: Io, req: PageRequest) => Answer | Promise<Answer>;
export type On = {
  readonly page: (handler: PageHandler) => (c: Context) => Promise<Response>;
  readonly guard: (check: (req: PageRequest) => Answer | undefined) => MiddlewareHandler;
};

export const notFound = (): Page => ({ title: "Not found", body: message("Not found"), status: 404 });

export const forbidden = (what = "This page"): Page => ({ title: "Not allowed", body: message(`${what} is for the business's owners and admins`), status: 403, staff: true });

export const redirect = (to: string): Answer => ({ to });
