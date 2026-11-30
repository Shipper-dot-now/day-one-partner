// The parts of workerd's built-in modules that the Worker tests use, typed
// here rather than by Cloudflare's global types, which clash with Node's.
declare module "cloudflare:workers" {
  export const env: {
    HYPERDRIVE: { connectionString: string };
    STATE: { get(key: string): Promise<string | null> };
  };
  export const exports: {
    default: { fetch(input: string, init?: RequestInit): Promise<Response> };
  };
}
