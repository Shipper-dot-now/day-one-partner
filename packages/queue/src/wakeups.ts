import { AsyncLocalStorage } from "node:async_hooks";

/** The longest a Cloudflare queue message can be delayed. */
const MAX_DELAY_SECONDS = 24 * 60 * 60;

/**
 * Gathers the wake-ups the queue asks for during one invocation (a request,
 * a queue batch, a cron run), so the caller can send them as delayed queue
 * messages once its work is done and its transactions have committed. A
 * wake-up further off than a message can wait is dropped: the regular
 * cron sweep reaches that job.
 */
export function createWakeups() {
  const current = new AsyncLocalStorage<Set<number>>();
  return {
    wake(delaySeconds: number): void {
      const delay = Math.max(0, Math.ceil(delaySeconds));
      if (delay <= MAX_DELAY_SECONDS) current.getStore()?.add(delay);
    },
    /** Runs `task`, returning its result and the distinct delays asked for. */
    async collect<T>(
      task: () => Promise<T>,
    ): Promise<{ result: T; delays: number[] }> {
      const delays = new Set<number>();
      const result = await current.run(delays, task);
      return { result, delays: [...delays] };
    },
  };
}
