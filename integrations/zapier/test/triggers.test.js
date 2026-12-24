const {
  App,
  appTester,
  api,
  authData,
  credential,
  affiliate,
  event,
  nock,
  useNock,
  OTHER_PROGRAM,
  PROGRAM,
  SERVER,
  WS,
} = require("./helpers");

useNock();

describe("authentication", () => {
  it("checks the key and labels the connection with the workspace", async () => {
    api();
    const result = await appTester(App.authentication.test, { authData });
    expect(result).toEqual(credential);
    const label = App.authentication.connectionLabel({}, { inputData: result });
    expect(label).toBe("Acme (olu@example.com)");
  });

  it("turns a refused key into an expired-auth error with plain words", async () => {
    nock(SERVER).get("/v1/credential").reply(401, { error: "invalid_api_key" });
    await expect(
      appTester(App.authentication.test, { authData }),
    ).rejects.toThrow(/refused the API key/);
  });

  it("talks to a self-hosted server, and refuses an address that is not https", async () => {
    nock("https://partners.example.com")
      .get("/v1/credential")
      .reply(200, credential);
    await appTester(App.authentication.test, {
      authData: { ...authData, serverUrl: "https://partners.example.com/" },
    });
    for (const serverUrl of [
      "http://partners.example.com",
      "partners.example.com",
      "https://x.com/app",
      "https://a:b@x.com",
    ]) {
      await expect(
        appTester(App.authentication.test, {
          authData: { ...authData, serverUrl },
        }),
      ).rejects.toThrow(/isn't a server address/);
    }
  });
});

describe("instant triggers", () => {
  const trigger = App.triggers.affiliate_created.operation;

  it("adds a webhook endpoint for its events when the Zap turns on", async () => {
    api()
      .post(`/v1/workspaces/${WS}/webhooks`, {
        url: "https://hooks.zapier.com/hooks/standard/1/abc",
        description: "Zapier: New Affiliate Application",
        eventTypes: ["affiliate.created"],
      })
      .reply(201, { endpoint: { id: "ep-1" }, secret: "whsec_x" });
    const result = await appTester(trigger.performSubscribe, {
      authData,
      targetUrl: "https://hooks.zapier.com/hooks/standard/1/abc",
    });
    expect(result).toEqual({ endpointId: "ep-1" });
  });

  it("subscribes the payout trigger to both of its events", async () => {
    api()
      .post(
        `/v1/workspaces/${WS}/webhooks`,
        (body) => body.eventTypes.join() === "payout.returned,payout.cancelled",
      )
      .reply(201, { endpoint: { id: "ep-2" }, secret: "whsec_x" });
    await appTester(App.triggers.payout_undone.operation.performSubscribe, {
      authData,
      targetUrl: "https://hooks.zapier.com/x",
    });
  });

  it("deletes the endpoint when the Zap turns off, even if it is already gone", async () => {
    api().delete(`/v1/workspaces/${WS}/webhooks/ep-1`).reply(204);
    await appTester(trigger.performUnsubscribe, {
      authData,
      subscribeData: { endpointId: "ep-1" },
    });
    api()
      .delete(`/v1/workspaces/${WS}/webhooks/ep-1`)
      .reply(404, { error: "webhook_endpoint_not_found" });
    await appTester(trigger.performUnsubscribe, {
      authData,
      subscribeData: { endpointId: "ep-1" },
    });
  });

  it("explains a full workspace instead of failing silently", async () => {
    api()
      .post(`/v1/workspaces/${WS}/webhooks`)
      .reply(409, {
        error: "too_many_webhook_endpoints",
        problems: [
          "A workspace can have 20 webhook endpoints. Delete one you no longer use.",
        ],
      });
    await expect(
      appTester(trigger.performSubscribe, {
        authData,
        targetUrl: "https://hooks.zapier.com/x",
      }),
    ).rejects.toThrow(/20 webhook endpoints/);
  });

  it("turns a delivered event into the object plus which event it was", async () => {
    const data = { ...affiliate(), programId: PROGRAM };
    const items = await appTester(trigger.perform, {
      authData,
      inputData: {},
      cleanedRequest: event("affiliate.created", data),
    });
    expect(items).toEqual([
      {
        ...data,
        event: {
          id: "019a5c4e-8f0b-7c55-b0d4-2f8e7d9b1a33",
          type: "affiliate.created",
          createdAt: "2026-11-07T08:10:19.000Z",
          livemode: true,
        },
      },
    ]);
  });

  it("drops other events, test pings, and events outside the chosen program", async () => {
    const data = { ...affiliate(), programId: PROGRAM };
    const run = (cleanedRequest, inputData = {}) =>
      appTester(trigger.perform, { authData, inputData, cleanedRequest });
    expect(await run(event("affiliate.updated", data))).toEqual([]);
    expect(await run(event("webhook.test", { message: "hi" }))).toEqual([]);
    expect(await run({})).toEqual([]);
    expect(
      await run(event("affiliate.created", data), { programId: OTHER_PROGRAM }),
    ).toEqual([]);
    expect(
      await run(event("affiliate.created", data), { programId: PROGRAM }),
    ).toHaveLength(1);
    expect(
      await run(event("affiliate.created", data), { programId: "" }),
    ).toHaveLength(1);
  });

  it("filters affiliate changes by status, and commission changes by kind", async () => {
    const updated = App.triggers.affiliate_updated.operation;
    const approved = event("affiliate.updated", {
      ...affiliate({ status: "approved" }),
      programId: PROGRAM,
    });
    expect(
      await appTester(updated.perform, {
        authData,
        inputData: { status: "approved" },
        cleanedRequest: approved,
      }),
    ).toHaveLength(1);
    expect(
      await appTester(updated.perform, {
        authData,
        inputData: { status: "rejected" },
        cleanedRequest: approved,
      }),
    ).toEqual([]);

    const changed = App.triggers.commission_updated.operation;
    const refund = event("commission.updated", {
      id: "c1",
      programId: PROGRAM,
      change: "refunded",
    });
    expect(
      await appTester(changed.perform, {
        authData,
        inputData: { change: "refunded" },
        cleanedRequest: refund,
      }),
    ).toHaveLength(1);
    expect(
      await appTester(changed.perform, {
        authData,
        inputData: { change: "disputed" },
        cleanedRequest: refund,
      }),
    ).toEqual([]);
  });

  it("shows the newest real affiliates as samples, with their program", async () => {
    api()
      .get(`/v1/workspaces/${WS}/programs`)
      .reply(200, {
        programs: [
          { id: PROGRAM, name: "Acme" },
          { id: OTHER_PROGRAM, name: "Beta" },
        ],
      });
    api()
      .get(`/v1/workspaces/${WS}/programs/${PROGRAM}/affiliates`)
      .query({ limit: 3 })
      .reply(200, {
        affiliates: [
          affiliate({ id: "a-old", appliedAt: "2026-01-01T00:00:00.000Z" }),
        ],
        nextBefore: null,
        total: 1,
        pending: 1,
      });
    api()
      .get(`/v1/workspaces/${WS}/programs/${OTHER_PROGRAM}/affiliates`)
      .query({ limit: 3 })
      .reply(200, {
        affiliates: [
          affiliate({ id: "a-new", appliedAt: "2026-06-01T00:00:00.000Z" }),
        ],
        nextBefore: null,
        total: 1,
        pending: 1,
      });
    const items = await appTester(trigger.performList, {
      authData,
      inputData: {},
    });
    expect(
      items.map((item) => [item.id, item.programId, item.event.type]),
    ).toEqual([
      ["a-new", OTHER_PROGRAM, "affiliate.created"],
      ["a-old", PROGRAM, "affiliate.created"],
    ]);
  });

  it("shows paid payouts from the latest batches as samples", async () => {
    api()
      .get(`/v1/workspaces/${WS}/payout-batches`)
      .reply(200, {
        batches: [
          {
            id: "b1",
            payouts: [
              { id: "p1", status: "paid" },
              { id: "p2", status: "pending" },
            ],
          },
        ],
      });
    const items = await appTester(
      App.triggers.payout_paid.operation.performList,
      { authData, inputData: {} },
    );
    expect(items.map((item) => item.id)).toEqual(["p1"]);
  });
});
