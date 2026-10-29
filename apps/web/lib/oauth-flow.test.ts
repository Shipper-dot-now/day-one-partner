import { describe, expect, it } from "vitest";
import { oauthResumePath } from "./oauth-flow";

describe("resuming an agent's sign-in", () => {
  it("goes back to the authorization request without its signature", () => {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: "agent-1",
      redirect_uri: "https://claude.ai/api/mcp/auth_callback",
      state: "abc",
      code_challenge: "xyz",
      resource: "https://app.dayonepartner.com/v1/mcp",
      exp: "1793260000",
      ba_iat: "1793259000",
      sig: "signature",
    });
    params.append("ba_param", "client_id");
    const path = oauthResumePath(params);
    expect(path).not.toBeNull();
    const url = new URL(path ?? "", "https://app.dayonepartner.com");
    expect(url.pathname).toBe("/api/auth/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "agent-1",
      redirect_uri: "https://claude.ai/api/mcp/auth_callback",
      state: "abc",
      code_challenge: "xyz",
      resource: "https://app.dayonepartner.com/v1/mcp",
    });
  });

  it("leaves ordinary sign-ins alone", () => {
    expect(oauthResumePath(new URLSearchParams("next=/workspaces"))).toBeNull();
    expect(oauthResumePath(new URLSearchParams("client_id=x"))).toBeNull();
  });
});
