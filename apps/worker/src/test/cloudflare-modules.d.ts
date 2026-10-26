// The parts of workerd's built-in modules that the Worker tests use, typed
// here rather than by Cloudflare's global types, which clash with Node's.
declare module "cloudflare:workers" {
  export const env: {
    HYPERDRIVE: { connectionString: string };
    STATE: {
      get(key: string): Promise<string | null>;
      put(key: string, value: string): Promise<void>;
      delete(key: string): Promise<void>;
    };
  };
}

declare module "cloudflare:test" {
  export function createExecutionContext(): {
    waitUntil(promise: Promise<unknown>): void;
  };
  export function waitOnExecutionContext(context: unknown): Promise<void>;
  export function createScheduledController(options: {
    scheduledTime: Date;
    cron?: string;
  }): { scheduledTime: number };
  export function createMessageBatch(
    queueName: string,
    messages: {
      id: string;
      timestamp: Date;
      attempts: number;
      body: unknown;
    }[],
  ): unknown;
}
