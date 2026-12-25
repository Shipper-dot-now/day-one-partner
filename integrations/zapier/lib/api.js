/**
 * Day One Partner's REST API (docs/api.md). The hosted service unless the
 * connection names a self-hosted server.
 */
const HOSTED_URL = "https://app.dayonepartner.com";

/**
 * The server a connection talks to, without a trailing slash: the hosted
 * service, or a self-hosted dashboard's https address (just the origin).
 * DOP_SERVER_URL points tests at a local server.
 */
function serverOf(bundle) {
  const given = String(bundle.authData?.serverUrl || "").trim();
  if (!given)
    return (process.env.DOP_SERVER_URL || HOSTED_URL).replace(/\/+$/, "");
  let url;
  try {
    url = new URL(given);
  } catch (_error) {
    url = null;
  }
  if (
    url?.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new Error(
      `"${given}" isn't a server address. Leave Server address empty for Day One Partner, or enter your own dashboard's https address, such as https://partners.example.com.`,
    );
  }
  return url.origin;
}

const apiUrl = (bundle, path) => `${serverOf(bundle)}${path}`;

/** Sends a request and returns its parsed JSON body (null for 204). */
async function call(z, bundle, { method, path, body, params }) {
  const response = await z.request({
    method,
    url: apiUrl(bundle, path),
    body,
    params,
  });
  return response.status === 204 ? null : response.data;
}

/** The workspace and member the connected key acts as. */
function credential(z, bundle) {
  return call(z, bundle, { method: "GET", path: "/v1/credential" });
}

/** `/v1/workspaces/{id}` plus `suffix`, for the key's own workspace. */
async function workspacePath(z, bundle, suffix) {
  const { workspace } = await credential(z, bundle);
  return `/v1/workspaces/${encodeURIComponent(workspace.id)}${suffix}`;
}

/** Calls a route of the key's workspace: `path` follows its id. */
async function inWorkspace(z, bundle, request) {
  const path = await workspacePath(z, bundle, request.path);
  return call(z, bundle, { ...request, path });
}

const isBlank = (value) =>
  value === undefined || value === null || String(value).trim() === "";

module.exports = {
  HOSTED_URL,
  apiUrl,
  call,
  credential,
  inWorkspace,
  isBlank,
  serverOf,
};
