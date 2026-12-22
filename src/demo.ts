//purity:shell
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { sql } from "./db.js";
import { hasGuestPass } from "./identity.js";
import { writeSample } from "./seed.js";
import { inngest, log } from "./whisk.js";

export const demoOn = process.env.DEMO === "1";

const COOKIE = "guest";
export const hasGuestCookie = (c: Context) => hasGuestPass(getCookie(c, COOKIE), getCookie(c, `__Host-${COOKIE}`));

export const demoRoutes = (app: Hono) => {
  app.post("/demo/start", (c) => {
    if (!demoOn) return c.notFound();
    setCookie(c, COOKIE, "1", { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: 60 * 60 * 24 });
    return c.redirect("/admin", 303);
  });
  app.get("/demo/leave", (c) => {
    if (!demoOn) return c.notFound();
    deleteCookie(c, COOKIE, { path: "/", secure: true });
    return c.redirect("/", 303);
  });
};

const TABLES = ["checks", "monitors", "emails", "api_keys", "subscribers", "incident_updates", "incident_components", "incidents", "status_changes", "components", "component_groups"];

export const resetDemo = async (now = new Date()) =>
  sql.begin(async (tx) => {
    await tx`truncate ${tx(TABLES)} restart identity cascade`;
    await tx`update settings set name = 'Status', logo_upload = null, accent = '#2f5d8a', website_url = '', support_url = '', time_zone = 'America/New_York', email_from = '' where id = 1`;
    await writeSample(tx, now);
  });

export const demoFunctions = () =>
  demoOn
    ? [
        inngest.createFunction({ id: "demo-reset", triggers: [{ cron: "0 3 * * *" }] }, async ({ step }) => {
          await step.run("reset", async () => {
            await resetDemo();
            log.info("demo reset to the sample");
          });
        }),
      ]
    : [];
