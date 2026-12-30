import { OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { workspaceSession } from "./auth/bearer.ts";
import { handleAuthRequest } from "./auth/handler.ts";
import { session } from "./auth/middleware.ts";
import { refuseLocked } from "./billing/guard.ts";
import type { AppDeps, AppEnv } from "./context.ts";
import { invalidRequest } from "./lib/openapi.ts";
import { documentInfo, publicDocument } from "./lib/openapi-document.ts";
import { mcpRoutes } from "./mcp/route.ts";
import { clientIp, withTrustedIp } from "./middleware/client-ip.ts";
import { rateLimit } from "./middleware/rate-limit.ts";
import { requestLogger } from "./middleware/request-logger.ts";
import { affiliateRoutes } from "./routes/affiliates.ts";
import { agentConnectionRoutes } from "./routes/agent-connections.ts";
import { announcementRoutes } from "./routes/announcements.ts";
import { apiKeyRoutes } from "./routes/api-keys.ts";
import { authProviderRoutes } from "./routes/auth-providers.ts";
import { billingRoutes } from "./routes/billing.ts";
import { billingCheckoutRoutes } from "./routes/billing-checkout.ts";
import { billingWebhookRoutes } from "./routes/billing-webhook.ts";
import { brandRoutes } from "./routes/brand.ts";
import { commissionDetailRoutes } from "./routes/commission-detail.ts";
import { commissionRoutes } from "./routes/commissions.ts";
import { credentialRoutes } from "./routes/credential.ts";
import { customDomainRoutes } from "./routes/custom-domain.ts";
import { embedRoutes } from "./routes/embed.ts";
import { embedInvitationRoutes } from "./routes/embed-invitations.ts";
import { embedSettingsRoutes } from "./routes/embed-settings.ts";
import { embedStatsRoutes } from "./routes/embed-stats.ts";
import { exportRoutes } from "./routes/exports.ts";
import { fileRoutes } from "./routes/files.ts";
import { healthRoutes } from "./routes/health.ts";
import { joinRoutes } from "./routes/join.ts";
import { managedPayoutRoutes } from "./routes/managed-payouts.ts";
import { managedPayoutMeRoutes } from "./routes/managed-payouts-me.ts";
import { migrationAiProviderRoutes } from "./routes/migration-ai-providers.ts";
import { migrationBalanceReleaseRoutes } from "./routes/migration-balance-release.ts";
import { migrationColumnRoutes } from "./routes/migration-columns.ts";
import { migrationConnectorRoutes } from "./routes/migration-connectors.ts";
import { migrationCustomerRoutes } from "./routes/migration-customers.ts";
import { migrationHistoryRoutes } from "./routes/migration-history.ts";
import { migrationImportRoutes } from "./routes/migration-imports.ts";
import { migrationMappingRoutes } from "./routes/migration-mapping.ts";
import { migrationNormalizeRoutes } from "./routes/migration-normalize.ts";
import { migrationUploadRoutes } from "./routes/migration-uploads.ts";
import { migrationRoutes } from "./routes/migrations.ts";
import { paymentProviderRoutes } from "./routes/payment-providers.ts";
import { payoutAccountRoutes } from "./routes/payout-accounts.ts";
import { payoutBatchRoutes } from "./routes/payout-batches.ts";
import { payoutCompanyRoutes } from "./routes/payout-companies.ts";
import { payoutProfileRoutes } from "./routes/payout-profile.ts";
import { payoutSendRoutes } from "./routes/payout-send.ts";
import { payoutRoutes } from "./routes/payouts.ts";
import { postRoutes } from "./routes/posts.ts";
import { programRoutes } from "./routes/programs.ts";
import { promotionCodeRoutes } from "./routes/promotion-codes.ts";
import { providerWebhookRoutes } from "./routes/provider-webhooks.ts";
import { reconciliationRoutes } from "./routes/reconciliation.ts";
import { reportRoutes } from "./routes/reports.ts";
import { setupCheckRoutes } from "./routes/setup-check.ts";
import { sitePortalRoutes } from "./routes/site-portal.ts";
import { siteSignInRoutes } from "./routes/site-sign-in.ts";
import { staffRoutes } from "./routes/staff.ts";
import { statsRoutes } from "./routes/stats.ts";
import { stripeConnectRoutes } from "./routes/stripe-connect.ts";
import { stripeDisconnectRoutes } from "./routes/stripe-disconnect.ts";
import { stripeKeyRoutes } from "./routes/stripe-key.ts";
import { stripeWebhookRoutes } from "./routes/stripe-webhook.ts";
import { trackingRoutes } from "./routes/tracking.ts";
import { webhookRoutes } from "./routes/webhooks.ts";
import { workspaceCreationRoutes } from "./routes/workspace-creation.ts";
import { workspaceIconRoutes } from "./routes/workspace-icons.ts";

/** Where a company uploads a banner or file for its affiliates. */
const UPLOAD_PATH = /^\/v1\/workspaces\/[^/]+\/programs\/[^/]+\/files$/;

/**
 * Builds the HTTP app from its dependencies without binding a port, so tests
 * drive it through `app.request()` against a real database.
 */
export function createApp(deps: AppDeps) {
  const { auth, logger, urls } = deps;
  // Requests a route's schema refuses get one JSON shape (lib/openapi.ts).
  const app = new OpenAPIHono<AppEnv>({ defaultHook: invalidRequest });

  // Reuses an incoming X-Request-Id or mints one, and echoes it back so a
  // caller can quote it when reporting a problem.
  app.use(requestId());
  app.use(requestLogger(logger));
  // Before anything that rewraps the request.
  app.use(clientIp(deps.proxySecret, deps.onCloudflare ?? false));
  // Nothing we accept is near this; it stops one huge request from using up
  // the server's memory. Routes that expect less set their own, lower limit.
  // A banner or file for affiliates is the one exception: up to 5 MB, sent
  // as base64.
  const fileUpload = bodyLimit({ maxSize: 7_000_000 });
  const anyRequest = bodyLimit({ maxSize: 2_000_000 });
  app.use((c, next) =>
    c.req.method === "POST" && UPLOAD_PATH.test(c.req.path)
      ? fileUpload(c, next)
      : anyRequest(c, next),
  );
  // The tracking endpoints, open to any website, limit themselves
  // (routes/tracking.ts): a report from a site already on file is answered
  // before the limiter, which counts in the database.
  app.use(
    "/v1/embed/*",
    rateLimit(deps.rateLimiter, { name: "embed", window: 60, max: 60 }),
  );
  // Signing in on a company's own domain: a few codes a minute is plenty.
  app.use(
    "/v1/sites/:hostname/code",
    rateLimit(deps.rateLimiter, { name: "site-code", window: 60, max: 5 }),
  );
  app.use(
    "/v1/sites/:hostname/session",
    rateLimit(deps.rateLimiter, { name: "site-session", window: 60, max: 10 }),
  );

  // Only the dashboard may call authenticated routes from a browser.
  const dashboard = cors({ origin: urls.web, credentials: true });
  app.use("/api/auth/*", dashboard);
  app.use("/v1/workspaces/*", dashboard);

  app.all("/api/auth/*", (c) =>
    handleAuthRequest(auth, withTrustedIp(c.req.raw, c.get("clientIp"))),
  );
  app.use("/v1/workspaces/*", workspaceSession(deps));
  app.use("/v1/stripe/*", session(auth));
  app.use("/v1/programs/*", session(auth));
  app.use("/v1/me/*", session(auth));
  app.use("/v1/staff/*", session(auth));
  app.use("/v1/workspaces/:workspaceId/*", refuseLocked(deps));

  registerRoutes(app, deps);
  app.route(
    "/",
    mcpRoutes(deps, (request) => app.fetch(request)),
  );

  // The public reference (docs/api.md); openapi-cli.ts writes the whole
  // document, dashboard routes included, for the typed client.
  app.get("/openapi.json", (c) =>
    c.json(publicDocument(app.getOpenAPI31Document(documentInfo), urls.web)),
  );

  handleErrors(app, logger);
  return app;
}

/** Unknown routes and unexpected failures, as JSON errors. */
function handleErrors(app: OpenAPIHono<AppEnv>, logger: AppDeps["logger"]) {
  app.notFound((c) => c.json({ error: "not_found" }, 404));

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();

    const id = c.get("requestId");
    logger.error({ err: error, requestId: id }, "unhandled error");
    return c.json({ error: "internal_error", requestId: id }, 500);
  });
}

/** Every route group, in the order they're matched after the middleware. */
function registerRoutes(app: OpenAPIHono<AppEnv>, deps: AppDeps) {
  app.route("/", healthRoutes(deps));
  app.route("/", authProviderRoutes(deps));
  app.route("/", stripeConnectRoutes(deps));
  app.route("/", stripeKeyRoutes(deps));
  app.route("/", stripeDisconnectRoutes(deps));
  app.route("/", paymentProviderRoutes(deps));
  app.route("/", programRoutes(deps));
  app.route("/", affiliateRoutes(deps));
  app.route("/", apiKeyRoutes(deps));
  app.route("/", credentialRoutes(deps));
  app.route("/", agentConnectionRoutes(deps));
  app.route("/", webhookRoutes(deps));
  app.route("/", embedSettingsRoutes(deps));
  app.route("/", embedRoutes(deps));
  app.route("/", embedInvitationRoutes(deps));
  app.route("/", embedStatsRoutes(deps));
  app.route("/", promotionCodeRoutes(deps));
  app.route("/", postRoutes(deps));
  app.route("/", fileRoutes(deps));
  app.route("/", statsRoutes(deps));
  app.route("/", reportRoutes(deps));
  app.route("/", setupCheckRoutes(deps));
  app.route("/", commissionRoutes(deps));
  app.route("/", commissionDetailRoutes(deps));
  app.route("/", reconciliationRoutes(deps));
  app.route("/", exportRoutes(deps));
  app.route("/", payoutRoutes(deps));
  app.route("/", payoutBatchRoutes(deps));
  app.route("/", payoutProfileRoutes(deps));
  app.route("/", payoutCompanyRoutes(deps));
  app.route("/", payoutAccountRoutes(deps));
  app.route("/", payoutSendRoutes(deps));
  app.route("/", managedPayoutRoutes(deps));
  app.route("/", managedPayoutMeRoutes(deps));
  app.route("/", billingRoutes(deps));
  app.route("/", billingCheckoutRoutes(deps));
  app.route("/", staffRoutes(deps));
  app.route("/", joinRoutes(deps));
  app.route("/", workspaceIconRoutes(deps));
  app.route("/", workspaceCreationRoutes(deps));
  app.route("/", customDomainRoutes(deps));
  app.route("/", brandRoutes(deps));
  app.route("/", announcementRoutes(deps));
  app.route("/", siteSignInRoutes(deps));
  app.route("/", sitePortalRoutes(deps));
  app.route("/", migrationRoutes(deps));
  app.route("/", migrationNormalizeRoutes(deps));
  app.route("/", migrationHistoryRoutes(deps));
  app.route("/", migrationBalanceReleaseRoutes(deps));
  app.route("/", migrationMappingRoutes(deps));
  app.route("/", migrationAiProviderRoutes(deps));
  app.route("/", migrationColumnRoutes(deps));
  app.route("/", migrationUploadRoutes(deps));
  app.route("/", migrationImportRoutes(deps));
  app.route("/", migrationCustomerRoutes(deps));
  app.route("/", migrationConnectorRoutes(deps));
  app.route("/", stripeWebhookRoutes(deps));
  app.route("/", providerWebhookRoutes(deps));
  app.route("/", billingWebhookRoutes(deps));
  app.route("/", trackingRoutes(deps));
}
