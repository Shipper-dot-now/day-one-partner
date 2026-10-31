// The dashboard Worker's own bindings (tooling/deploy/alchemy.run.ts), next
// to the ones OpenNext declares.
interface CloudflareEnv {
  /** The API Worker, through a service binding. */
  API?: { fetch(request: Request): Promise<Response> };
  /** Set on staging and previews: pages answer with `X-Robots-Tag: noindex`. */
  NOINDEX?: string;
}
