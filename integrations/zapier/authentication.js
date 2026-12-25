const { HOSTED_URL, apiUrl } = require("./lib/api");

module.exports = {
  type: "custom",
  fields: [
    {
      key: "apiKey",
      label: "API key",
      type: "password",
      required: true,
      helpText:
        "In Day One Partner open **AI agents** and create an API key as an owner or admin ([how](https://github.com/Shipper-dot-now/day-one-partner/blob/main/docs/ai-agents.md#api-keys)). It starts with `dop_api_` and works in the workspace you made it in.",
    },
    {
      key: "serverUrl",
      label: "Server address",
      type: "string",
      required: false,
      helpText: `Leave empty for Day One Partner (${HOSTED_URL}). Only if you host Day One Partner yourself: your dashboard's address, such as https://partners.example.com.`,
    },
  ],
  test: (z, bundle) =>
    z
      .request({ url: apiUrl(bundle, "/v1/credential") })
      .then((response) => response.data),
  // From GET /v1/credential: the workspace's name and who the key acts as.
  connectionLabel: (_z, bundle) => {
    const { workspace, user } = bundle.inputData;
    return workspace && user ? `${workspace.name} (${user.email})` : "";
  },
};
