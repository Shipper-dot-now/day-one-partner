import { z } from "zod";

/**
 * What we need of Cloudflare for a company's own domain: a custom hostname
 * in our zone (Cloudflare for SaaS), whose certificate Cloudflare issues
 * once the company's CNAME points at us, and a route sending that hostname
 * to the dashboard Worker. Tests swap in a fake.
 */
export type CustomHostnames = {
  add: (hostname: string) => Promise<{ hostnameId: string; routeId: string }>;
  /** Whether it serves yet, and what Cloudflare still waits for if not. */
  check: (
    hostnameId: string,
  ) => Promise<{ active: boolean; problem: string | null }>;
  remove: (ids: {
    hostnameId: string | null;
    routeId: string | null;
  }) => Promise<void>;
};

export type CloudflareConfig = {
  zoneId: string;
  apiToken: string;
  /** The dashboard Worker's script name, which the hostname is routed to. */
  worker: string;
  fetchFn?: typeof fetch;
};

/** Cloudflare refused or couldn't be reached; carries no request data. */
export class CloudflareError extends Error {
  readonly status: number | undefined;
  /** Cloudflare's own error codes, e.g. 1406 for a hostname already added. */
  readonly codes: number[];

  constructor(status: number | undefined, codes: number[] = []) {
    super(
      status
        ? `Cloudflare refused the request (HTTP ${status})`
        : "Cloudflare request failed or timed out",
    );
    this.name = "CloudflareError";
    this.status = status;
    this.codes = codes;
  }
}

/** Cloudflare's code for a custom hostname that already exists. */
export const DUPLICATE_HOSTNAME = 1406;

const Failure = z.object({
  errors: z.array(z.object({ code: z.number() })).default([]),
});
const Messages = z
  .array(z.object({ message: z.string() }).or(z.string()))
  .nullish();
const Hostname = z.object({
  result: z.object({
    id: z.string(),
    status: z.string(),
    verification_errors: z.array(z.string()).nullish(),
    ssl: z
      .object({ status: z.string().nullish(), validation_errors: Messages })
      .nullish(),
  }),
});
const Route = z.object({ result: z.object({ id: z.string() }) });

type HostnameResult = z.infer<typeof Hostname>["result"];

/** The first thing Cloudflare says is still wrong, if anything. */
function problemOf(result: HostnameResult): string | null {
  const [verification] = result.verification_errors ?? [];
  if (verification) return verification;
  const [validation] = result.ssl?.validation_errors ?? [];
  if (!validation) return null;
  return typeof validation === "string" ? validation : validation.message;
}

export function createCustomHostnames(
  config: CloudflareConfig,
): CustomHostnames {
  const { zoneId, apiToken, worker, fetchFn = fetch } = config;
  const base = `https://api.cloudflare.com/client/v4/zones/${zoneId}`;

  async function call(method: string, path: string, body?: unknown) {
    let response: Response;
    try {
      response = await fetchFn(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(10_000),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new CloudflareError(undefined);
    }
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const failure = Failure.safeParse(json);
      throw new CloudflareError(
        response.status,
        failure.success ? failure.data.errors.map((error) => error.code) : [],
      );
    }
    return json;
  }

  /** Deleting what's already gone is done, not a failure. */
  async function remove(path: string) {
    await call("DELETE", path).catch((error: unknown) => {
      if (error instanceof CloudflareError && error.status === 404) return;
      throw error;
    });
  }

  return {
    async add(hostname) {
      const created = Hostname.parse(
        await call("POST", "/custom_hostnames", {
          hostname,
          // Cloudflare proves the domain over HTTP once its CNAME points
          // at us: the company adds one DNS record and nothing else.
          ssl: { method: "http", type: "dv" },
        }),
      ).result;
      try {
        const route = Route.parse(
          await call("POST", "/workers/routes", {
            pattern: `${hostname}/*`,
            script: worker,
          }),
        ).result;
        return { hostnameId: created.id, routeId: route.id };
      } catch (error) {
        await remove(`/custom_hostnames/${created.id}`).catch(() => undefined);
        throw error;
      }
    },
    async check(hostnameId) {
      const { result } = Hostname.parse(
        await call("GET", `/custom_hostnames/${hostnameId}`),
      );
      const active =
        result.status === "active" && result.ssl?.status === "active";
      return { active, problem: active ? null : problemOf(result) };
    },
    async remove({ hostnameId, routeId }) {
      if (routeId) await remove(`/workers/routes/${routeId}`);
      if (hostnameId) await remove(`/custom_hostnames/${hostnameId}`);
    },
  };
}
