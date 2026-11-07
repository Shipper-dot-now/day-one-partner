import { describe, expect, it } from "vitest";
import { ApiError, createApiClient, dataOrThrow } from "./index.ts";

function clientReturning(response: Response) {
  return createApiClient({
    baseUrl: "http://api.test",
    fetch: () => Promise.resolve(response),
  });
}

const path = "/v1/workspaces/{workspaceId}/stripe" as const;
const params = { path: { workspaceId: "ws_1" } };

describe("dataOrThrow", () => {
  it("resolves to the body of a successful response", async () => {
    const client = clientReturning(Response.json({ connection: null }));
    await expect(dataOrThrow(client.GET(path, { params }))).resolves.toEqual({
      connection: null,
    });
  });

  it("rejects with the API's error message and status", async () => {
    const client = clientReturning(
      Response.json({ error: "Forbidden" }, { status: 403 }),
    );
    const failure = dataOrThrow(client.GET(path, { params }));
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({
      status: 403,
      message: "Forbidden",
    });
  });

  it("keeps the problems the API listed", async () => {
    const client = clientReturning(
      Response.json(
        { error: "missing_permissions", problems: ["Disputes"] },
        { status: 422 },
      ),
    );
    await expect(
      dataOrThrow(client.GET(path, { params })),
    ).rejects.toMatchObject({ status: 422, problems: ["Disputes"] });
  });

  it("falls back to the status when the body isn't an API error", async () => {
    const client = clientReturning(
      new Response("<html>Bad gateway</html>", { status: 502 }),
    );
    await expect(
      dataOrThrow(client.GET(path, { params })),
    ).rejects.toMatchObject({
      status: 502,
      message: "Request failed with status 502",
    });
  });
});

describe("ApiError details", () => {
  it("keeps where each validation problem is", async () => {
    const client = clientReturning(
      Response.json(
        {
          error: "invalid_request",
          problems: ["body.decision: Invalid option"],
        },
        { status: 400 },
      ),
    );
    await expect(
      dataOrThrow(client.GET(path, { params })),
    ).rejects.toMatchObject({
      status: 400,
      message: "invalid_request",
      problems: ["body.decision: Invalid option"],
    });
  });

  it("reads raw Zod issues and auth messages", async () => {
    const zod = clientReturning(
      Response.json(
        {
          success: false,
          error: {
            issues: [{ path: ["limit"], message: "Too big" }, { bad: true }],
          },
        },
        { status: 400 },
      ),
    );
    await expect(dataOrThrow(zod.GET(path, { params }))).rejects.toMatchObject({
      problems: ["limit: Too big"],
    });
    const auth = clientReturning(
      Response.json({ message: "Invalid email" }, { status: 400 }),
    );
    await expect(dataOrThrow(auth.GET(path, { params }))).rejects.toMatchObject(
      { message: "Invalid email", problems: [] },
    );
  });
});
