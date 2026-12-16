import {
  confirmConnectorSourceStopped,
  confirmConnectorTerms,
  connectorStatus,
  createConnector,
  deleteConnector,
  dismissConnector,
  listConnectors,
  mapConnectorProgram,
  refreshConnector,
  restartConnector,
  retryConnector,
  switchConnector,
  tellAffiliates,
} from "@dop/migrations/connectors";
import type { AppDeps } from "../context.ts";
import { migrationApp } from "../migrations/http.ts";
import { balanceUpdateRoutes } from "./migration-connector-balances.ts";
import {
  createConnectorRoute,
  deleteConnectorRoute,
  dismissConnectorRoute,
  getConnectorRoute,
  listConnectorRoute,
  mapConnectorRoute,
  refreshConnectorRoute,
  restartConnectorRoute,
  retryConnectorRoute,
  sourceStoppedConnectorRoute,
  switchConnectorRoute,
  tellAffiliatesConnectorRoute,
  termsConnectorRoute,
} from "./migration-connector-contracts.ts";
export function migrationConnectorRoutes(deps: AppDeps) {
  return migrationApp(deps, "connectors")
    .route("/", createRoutes(deps))
    .route("/", recoveryRoutes(deps))
    .route("/", balanceUpdateRoutes(deps))
    .openapi(listConnectorRoute, async (c) =>
      c.json(
        await listConnectors(
          deps.db,
          c.get("workspace").id,
          c.req.valid("query").includeDismissed === "true",
          deps.boss,
        ),
        200,
      ),
    )
    .openapi(getConnectorRoute, async (c) =>
      c.json(
        await connectorStatus(
          deps.db,
          {
            workspaceId: c.get("workspace").id,
            id: c.req.valid("param").connectorId,
          },
          deps.boss,
        ),
        200,
      ),
    )
    .openapi(switchConnectorRoute, async (c) =>
      c.json(
        await switchConnector(
          deps,
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
            id: c.req.valid("param").connectorId,
          },
          c.req.valid("json"),
        ),
        202,
      ),
    )
    .openapi(sourceStoppedConnectorRoute, async (c) =>
      c.json(
        await confirmConnectorSourceStopped(deps, {
          workspaceId: c.get("workspace").id,
          userId: c.get("session").user.id,
          id: c.req.valid("param").connectorId,
        }),
        200,
      ),
    )
    .openapi(tellAffiliatesConnectorRoute, async (c) =>
      c.json(
        await tellAffiliates(deps, {
          workspaceId: c.get("workspace").id,
          userId: c.get("session").user.id,
          id: c.req.valid("param").connectorId,
        }),
        200,
      ),
    )
    .openapi(mapConnectorRoute, async (c) =>
      c.json(
        await mapConnectorProgram(
          deps,
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
            id: c.req.valid("param").connectorId,
          },
          c.req.valid("json"),
        ),
        200,
      ),
    )
    .openapi(dismissConnectorRoute, async (c) =>
      c.json(
        await dismissConnector(
          deps,
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
            id: c.req.valid("param").connectorId,
          },
          c.req.valid("json").dismissed,
        ),
        200,
      ),
    );
}

function createRoutes(deps: AppDeps) {
  return migrationApp(deps, "connectors")
    .openapi(termsConnectorRoute, async (c) =>
      c.json(
        await confirmConnectorTerms(
          deps,
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
            id: c.req.valid("param").connectorId,
          },
          c.req.valid("json"),
        ),
        200,
      ),
    )
    .openapi(createConnectorRoute, async (c) =>
      c.json(
        await createConnector(
          {
            ...deps,
            encrypt: deps.credentialCipher.encrypt,
            livemode: deps.stripe.livemode,
          },
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
          },
          c.req.valid("json"),
        ),
        202,
      ),
    );
}

/** Continuing an import that stopped, starting one over, or deleting it. */
function recoveryRoutes(deps: AppDeps) {
  return migrationApp(deps, "connectors")
    .openapi(retryConnectorRoute, async (c) =>
      c.json(
        await retryConnector(deps, {
          workspaceId: c.get("workspace").id,
          userId: c.get("session").user.id,
          id: c.req.valid("param").connectorId,
        }),
        202,
      ),
    )
    .openapi(restartConnectorRoute, async (c) =>
      c.json(
        await restartConnector(deps, {
          workspaceId: c.get("workspace").id,
          userId: c.get("session").user.id,
          id: c.req.valid("param").connectorId,
        }),
        202,
      ),
    )
    .openapi(refreshConnectorRoute, async (c) =>
      c.json(
        await refreshConnector(
          { ...deps, encrypt: deps.credentialCipher.encrypt },
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
            id: c.req.valid("param").connectorId,
          },
          c.req.valid("json"),
        ),
        202,
      ),
    )
    .openapi(deleteConnectorRoute, async (c) => {
      await deleteConnector(deps, {
        workspaceId: c.get("workspace").id,
        id: c.req.valid("param").connectorId,
      });
      return c.body(null, 204);
    });
}
