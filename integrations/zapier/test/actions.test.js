const {
  App,
  appTester,
  api,
  authData,
  affiliate,
  useNock,
  PROGRAM,
  WS,
} = require("./helpers");

useNock();

describe("actions and searches", () => {
  it("approves an affiliate", async () => {
    api()
      .post(`/v1/workspaces/${WS}/affiliates/a1/decision`, {
        decision: "approve",
      })
      .reply(204);
    const result = await appTester(
      App.creates.decide_affiliate.operation.perform,
      {
        authData,
        inputData: { affiliateId: " a1 ", decision: "approve" },
      },
    );
    expect(result).toEqual({
      id: "a1",
      decision: "approve",
      status: "approved",
    });
  });

  it("says why a decision does not fit", async () => {
    api()
      .post(`/v1/workspaces/${WS}/affiliates/a1/decision`)
      .reply(409, { error: "decision_not_applicable" });
    await expect(
      appTester(App.creates.decide_affiliate.operation.perform, {
        authData,
        inputData: { affiliateId: "a1", decision: "reject" },
      }),
    ).rejects.toThrow(/Reject only on pending applicants/);
  });

  it("reviews a held commission", async () => {
    api()
      .post(`/v1/workspaces/${WS}/commissions/c1/review`, {
        decision: "reject",
      })
      .reply(204);
    const result = await appTester(
      App.creates.review_commission.operation.perform,
      {
        authData,
        inputData: { commissionId: "c1", decision: "reject" },
      },
    );
    expect(result).toEqual({ id: "c1", decision: "reject", reviewed: true });
    api()
      .post(`/v1/workspaces/${WS}/commissions/c2/review`)
      .reply(409, { error: "not_held" });
    await expect(
      appTester(App.creates.review_commission.operation.perform, {
        authData,
        inputData: { commissionId: "c2", decision: "approve" },
      }),
    ).rejects.toThrow(/isn't held for review/);
  });

  it("finds an affiliate by exact email, ignoring partial matches", async () => {
    api()
      .get(`/v1/workspaces/${WS}/programs/${PROGRAM}/affiliates`)
      .query({ search: "dana@example.com", limit: 20 })
      .reply(200, {
        affiliates: [
          affiliate(),
          affiliate({ id: "other", email: "dana@example.com.au" }),
        ],
        nextBefore: null,
        total: 2,
        pending: 2,
      });
    const found = await appTester(
      App.searches.find_affiliate.operation.perform,
      {
        authData,
        inputData: { email: " DANA@example.com ", programId: PROGRAM },
      },
    );
    expect(found.map((one) => [one.id, one.programId])).toEqual([
      ["019a5c4e-0000-7000-8000-000000000001", PROGRAM],
    ]);
  });

  it("lists held commissions and affiliates for the dropdowns", async () => {
    api()
      .get(`/v1/workspaces/${WS}/commissions`)
      .query({ held: "true", limit: 100 })
      .reply(200, {
        commissions: [
          {
            id: "c1",
            earned: { amount: "980", currency: "USD" },
            affiliate: { name: "Dana", email: "d@x.com" },
            paidAt: "2026-11-07T08:10:19.000Z",
          },
        ],
        nextBefore: null,
      });
    const held = await appTester(
      App.triggers.held_commission.operation.perform,
      { authData, inputData: {} },
    );
    expect(held).toEqual([
      { id: "c1", label: "9.80 USD for Dana (d@x.com), 2026-11-07" },
    ]);
  });
});
