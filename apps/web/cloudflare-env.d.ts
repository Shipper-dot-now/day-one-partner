// The dashboard Worker's own bindings (tooling/deploy/alchemy.run.ts), next
// to the ones OpenNext declares.
interface CloudflareEnv {
  /** The API Worker, through a service binding. */
  API?: { fetch(request: Request): Promise<Response> };
  /**
   * The dashboard's own address. A request on any other host is a company's
   * own domain, which serves only its sign-up pages (site-hosts.ts).
   */
  WEB_URL?: string;
  /** Set on staging and previews: pages answer with `X-Robots-Tag: noindex`. */
  NOINDEX?: string;
}
