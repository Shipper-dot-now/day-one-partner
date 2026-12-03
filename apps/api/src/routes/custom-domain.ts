import type { CustomDomain } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import { BrandJson } from "../brands/store.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { CloudflareError } from "../custom-domains/cloudflare.ts";
import {
  checkDomain,
  findDomain,
  findSite,
  removeDomain,
  setDomain,
} from "../custom-domains/store.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const CustomDomainJson = z
  .object({
    hostname: z.string(),
    /** Pending until the CNAME is seen and the certificate issued. */
    status: z.enum(["pending", "active"]),
    /** What is still missing, in Cloudflare's words; null when nothing is. */
    problem: z.string().nullable(),
    checkedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi("CustomDomain");

const CustomDomainStatusJson = z
  .object({
    /** Off where this install has no Cloudflare zone for companies' domains. */
    available: z.boolean(),
    /** What the company's CNAME record points at. */
    cnameTarget: z.string().nullable(),
    domain: CustomDomainJson.nullable(),
  })
  .openapi("CustomDomainStatus");

const SiteJson = z
  .object({
    companyName: z.string(),
    brand: BrandJson,
    /** The dashboard's origin, where promoters sign up and sign in. */
    appUrl: z.string(),
    programs: z.array(z.object({ slug: z.string(), name: z.string() })),
  })
  .openapi("Site");

function domainToJson(domain: CustomDomain): z.infer<typeof CustomDomainJson> {
  return {
    hostname: domain.hostname,
    status: domain.status,
    problem: domain.problem,
    checkedAt: domain.checkedAt?.toISOString() ?? null,
    createdAt: domain.createdAt.toISOString(),
  };
}

const params = z.object({ workspaceId: z.string().min(1) });
const path = "/v1/workspaces/{workspaceId}/custom-domain";
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const unreachable = errorResponse("Cloudflare couldn't be reached; try again");

function routes({ db }: AppDeps) {
  const managers = requireWorkspace(db, ["owner", "admin"]);
  return {
    status: createRoute({
      method: "get",
      path,
      summary: "The workspace's own domain for its sign-up pages",
      middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
      request: { params },
      responses: {
        200: {
          description: "The domain, if any, and the CNAME it needs",
          content: json(CustomDomainStatusJson),
        },
        ...workspaceErrors,
      },
    }),
    set: createRoute({
      method: "put",
      path,
      summary: "Put the sign-up pages on the company's own domain",
      description:
        "Takes a subdomain such as partners.acme.com. It serves once the company's CNAME points at `cnameTarget` and the certificate is issued; check with the check route.",
      middleware: [managers] as const,
      request: {
        params,
        body: {
          required: true,
          content: json(z.object({ hostname: z.string().min(1).max(300) })),
        },
      },
      responses: {
        200: { description: "Added, pending", content: json(CustomDomainJson) },
        ...workspaceErrors,
        409: errorResponse(
          "The workspace already has a domain (already_set), or another workspace has this one (hostname_taken)",
        ),
        422: errorResponse(
          "Not a usable hostname: invalid, not_subdomain or reserved",
        ),
        502: unreachable,
        503: errorResponse("Own domains aren't set up on this install"),
      },
    }),
    check: createRoute({
      method: "post",
      path: `${path}/check`,
      summary: "Check whether the domain serves yet",
      middleware: [managers] as const,
      request: { params },
      responses: {
        200: { description: "As it is now", content: json(CustomDomainJson) },
        ...workspaceErrors,
        409: errorResponse("No domain is set"),
        502: unreachable,
      },
    }),
    remove: createRoute({
      method: "delete",
      path,
      summary: "Remove the company's own domain",
      description: "The sign-up pages go back to the dashboard's address.",
      middleware: [managers] as const,
      request: { params },
      responses: {
        204: { description: "Removed" },
        ...workspaceErrors,
        409: errorResponse("No domain is set"),
        502: unreachable,
      },
    }),
    site: createRoute({
      method: "get",
      path: "/v1/sites/{hostname}",
      summary: "What a company's own domain shows",
      request: { params: z.object({ hostname: z.string().min(1).max(253) }) },
      responses: {
        200: { description: "The company", content: json(SiteJson) },
        404: errorResponse("No company's pages are served on this hostname"),
      },
    }),
  };
}

const STATUS = {
  unavailable: 503,
  cloudflare_failed: 502,
  already_set: 409,
  hostname_taken: 409,
  invalid: 422,
  not_subdomain: 422,
  reserved: 422,
} as const;

/** A company's own domain: managing it, and what the domain itself shows. */
export function customDomainRoutes(deps: AppDeps) {
  const { db, customDomains } = deps;
  const route = routes(deps);
  return new OpenAPIHono<AppEnv>()
    .openapi(route.status, async (c) => {
      const domain = await findDomain(db, c.get("workspace").id);
      return c.json(
        {
          available: customDomains !== null,
          cnameTarget: customDomains?.cnameTarget ?? null,
          domain: domain ? domainToJson(domain) : null,
        },
        200,
      );
    })
    .openapi(route.set, async (c) => {
      const result = await setDomain(deps, {
        workspaceId: c.get("workspace").id,
        hostname: c.req.valid("json").hostname,
      });
      if (result.ok) return c.json(domainToJson(result.domain), 200);
      return c.json({ error: result.reason }, STATUS[result.reason]);
    })
    .openapi(route.check, async (c) => {
      try {
        const domain = await checkDomain(deps, c.get("workspace").id);
        if (!domain) return c.json({ error: "no_domain" }, 409);
        return c.json(domainToJson(domain), 200);
      } catch (error) {
        if (!(error instanceof CloudflareError)) throw error;
        return c.json({ error: "cloudflare_failed" }, 502);
      }
    })
    .openapi(route.remove, async (c) => {
      try {
        const removed = await removeDomain(deps, c.get("workspace").id);
        if (!removed) return c.json({ error: "no_domain" }, 409);
        return c.body(null, 204);
      } catch (error) {
        if (!(error instanceof CloudflareError)) throw error;
        return c.json({ error: "cloudflare_failed" }, 502);
      }
    })
    .openapi(route.site, async (c) => {
      const site = await findSite(db, c.req.valid("param").hostname);
      if (!site) return c.json({ error: "site_not_found" }, 404);
      return c.json({ ...site, appUrl: deps.urls.web }, 200);
    });
}
