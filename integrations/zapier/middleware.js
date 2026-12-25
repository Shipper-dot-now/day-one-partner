/** Sends the connected account's API key as a Bearer token. */
function addApiKey(request, _z, bundle) {
  if (bundle.authData?.apiKey) {
    request.headers = request.headers || {};
    request.headers.Authorization = `Bearer ${String(bundle.authData.apiKey).trim()}`;
  }
  return request;
}

/** Plain words for the API's error codes, where its own aren't enough. */
const MESSAGES = {
  invalid_api_key:
    "Day One Partner refused the API key. Check it was copied whole, and that it has not been revoked (AI agents page).",
  forbidden:
    "The key's member can't do this. Make the key as an owner or admin of the workspace.",
  rate_limited:
    "Too many requests with this key just now. Zapier will try again.",
  api_key_not_allowed:
    "Only a person signed in to the Day One Partner dashboard can do this.",
  affiliate_not_found: "No affiliate with that ID in this workspace.",
  decision_not_applicable:
    "That decision doesn't fit the affiliate's status. Approve works on pending, rejected or suspended affiliates, Reject only on pending applicants, and Suspend only on approved affiliates.",
  commission_not_found: "No commission with that ID in this workspace.",
  not_held:
    "That commission isn't held for review, so it can't be approved or rejected.",
  too_many_webhook_endpoints:
    "This workspace has the most webhook endpoints allowed (20). Delete one under Webhooks, or turn off a Zap you no longer use.",
};

/**
 * Day One Partner errors are JSON `{ error, problems? }`; `problems` are
 * written for people, so they become the Zapier message as they are.
 */
function handleErrors(response, z) {
  if (response.status < 400) return response;
  let body = {};
  try {
    body =
      typeof response.json === "object" && response.json
        ? response.json
        : JSON.parse(response.content);
  } catch (_error) {
    // Not JSON: the generic message below.
  }
  const code = body?.error || `HTTP_${response.status}`;
  const problems =
    body && Array.isArray(body.problems) ? body.problems.join(" ") : "";
  const message =
    problems ||
    MESSAGES[code] ||
    `Day One Partner answered ${response.status} (${code}).`;
  if (response.status === 401) throw new z.errors.ExpiredAuthError(message);
  if (response.status === 429) throw new z.errors.ThrottledError(message, 60);
  throw new z.errors.Error(message, code, response.status);
}

module.exports = { addApiKey, handleErrors, MESSAGES };
