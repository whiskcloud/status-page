//purity:shell
import { demoFunctions } from "./demo.js";
import { fullBatch } from "./batches.js";
import { io } from "./io.js";
import { runChecks } from "./monitorRun.js";
import { queueUpdate, sendBatch } from "./notify.js";
import * as store from "./store.js";
import { inngest } from "./whisk.js";

export const notifySubscribers = inngest.createFunction(
  { id: "notify-subscribers", triggers: [{ event: "update.posted" }], retries: 4, concurrency: { limit: 1 } },
  async ({ event, step }) => {
    const id = Number(event.data.update_id);
    await step.run("queue", () => queueUpdate(io, id));
    const sendRest = async (): Promise<void> => {
      const sent = await step.run("send-batch", () => sendBatch(io, id));
      const more = fullBatch(sent);
      if (!more) return;
      await step.sleep("pace", "30s");
      return sendRest();
    };
    await sendRest();
  },
);

export const monitor = inngest.createFunction(
  { id: "monitor", triggers: [{ cron: "0-59/3 * * * *" }], concurrency: { limit: 1 }, retries: 0 },
  async ({ step }) => step.run("check", () => runChecks(io)),
);

export const tidy = inngest.createFunction({ id: "tidy", triggers: [{ cron: "30 3 * * *" }] }, async ({ step }) => {
  const week = () => new Date(Date.now() - 7 * 86_400_000);
  await step.run("drop-unconfirmed", () => store.dropUnconfirmed(week()));
  await step.run("drop-old-checks", () => store.dropOldChecks(week()));
});

export const functions = [notifySubscribers, monitor, tidy, ...demoFunctions()];
