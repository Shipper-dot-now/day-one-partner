import type { BetterAuthPlugin } from "better-auth";
import { AuthEmailUnavailableError } from "../mailer.ts";

/** Required email tasks must persist; keep Better Auth's handling for other tasks. */
export const requiredEmailDelivery = {
  id: "required-email-delivery",
  init(context) {
    const runTask = context.runInBackgroundOrAwait;
    context.runInBackgroundOrAwait = async (task) => {
      try {
        return await task;
      } catch (error) {
        if (error instanceof AuthEmailUnavailableError) throw error;
        return runTask(Promise.reject(error));
      }
    };
  },
} satisfies BetterAuthPlugin;
