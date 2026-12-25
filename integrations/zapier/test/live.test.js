/**
 * The integration against a running Day One Partner, end to end: connect,
 * turn a Zap on (an endpoint is added), an affiliate applies (the event
 * is queued for it), the Zap's actions approve and find them, and turning
 * the Zap off deletes the endpoint. Runs only with:
 *
 *   DOP_LIVE=1 DOP_SERVER_URL=http://localhost:3001 DOP_API_KEY=dop_api_…
 *   DOP_EMAILS_DIR=…/.logs/emails DOP_PROGRAM_SLUG=… npx jest test/live.test.js
 *
 * The local server must send email to files (EMAIL_TRANSPORT=preview) and
 * its worker must run, so the applicant can confirm their address.
 */
const fs = require("node:fs");
const path = require("node:path");
const zapier = require("zapier-platform-core");
const App = require("../index");

const live = process.env.DOP_LIVE === "1" ? describe : describe.skip;
const appTester = zapier.createAppTester(App);
const server = process.env.DOP_SERVER_URL;
const authData = { apiKey: process.env.DOP_API_KEY };
// Our own domain, which answers 404: the delivery is tried and fails at
// once, without sending anything to a third party.
const TARGET = "https://app.dayonepartner.com/zapier-live-test";

async function json(response) {
  const text = await response.text();
  if (!response.ok) throw new Error(`${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const withKey = (method, route, body) =>
  fetch(`${server}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${authData.apiKey}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }).then(json);

/** The newest emailed six-digit code for `email`. */
async function codeFor(email) {
  for (let tries = 0; tries < 30; tries++) {
    const dir = process.env.DOP_EMAILS_DIR;
    const files = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".txt"))
      .map((name) => path.join(dir, name))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    for (const file of files.slice(0, 10)) {
      const text = fs.readFileSync(file, "utf8");
      const match =
        text.includes(encodeURIComponent(email)) &&
        /Your code: (\d{6})/.exec(text);
      if (match) return match[1];
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`No code emailed to ${email}`);
}

/** Signs up a new person, confirms their email and applies to the program. */
async function applicant() {
  const email = `zap-applicant-${Date.now()}@example.test`;
  const headers = {
    "Content-Type": "application/json",
    Origin: "http://localhost:3000",
  };
  const password = `pw-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  await fetch(`${server}/api/auth/sign-up/email`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password, name: "Ari Applicant" }),
  }).then(json);
  const verified = await fetch(`${server}/api/auth/email-otp/verify-email`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, otp: await codeFor(email) }),
  });
  await json(verified.clone());
  const cookie = verified.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  await fetch(
    `${server}/v1/programs/${process.env.DOP_PROGRAM_SLUG}/applications`,
    {
      method: "POST",
      headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({ note: "Applying from the Zapier live test" }),
    },
  ).then(json);
  return email;
}

live("against a running Day One Partner", () => {
  jest.setTimeout(90_000);

  it("runs a whole Zap: connect, subscribe, event, approve, find, unsubscribe", async () => {
    const who = await appTester(App.authentication.test, { authData });
    const workspaceId = who.workspace.id;
    expect(who.kind).toBe("api_key");

    const programs = await appTester(App.triggers.program.operation.perform, {
      authData,
      inputData: {},
    });
    const program = programs.find(
      (one) => one.slug === process.env.DOP_PROGRAM_SLUG,
    );
    expect(program).toBeDefined();

    const { endpointId } = await appTester(
      App.triggers.affiliate_created.operation.performSubscribe,
      {
        authData,
        targetUrl: TARGET,
        inputData: { programId: program.id },
      },
    );
    const { endpoints } = await withKey(
      "GET",
      `/v1/workspaces/${workspaceId}/webhooks`,
    );
    expect(endpoints.find((one) => one.id === endpointId)).toMatchObject({
      url: TARGET,
      description: "Zapier: New Affiliate Application",
      eventTypes: ["affiliate.created"],
      enabled: true,
    });

    const email = await applicant();
    const { deliveries } = await withKey(
      "GET",
      `/v1/workspaces/${workspaceId}/webhooks/${endpointId}/deliveries`,
    );
    expect(deliveries.map((one) => one.eventType)).toEqual([
      "affiliate.created",
    ]);

    const samples = await appTester(
      App.triggers.affiliate_created.operation.performList,
      {
        authData,
        inputData: { programId: program.id },
      },
    );
    const sample = samples.find((one) => one.email === email);
    expect(sample).toMatchObject({
      status: "pending",
      programId: program.id,
      event: { type: "affiliate.created" },
    });

    const choices = await appTester(
      App.triggers.affiliate_choice.operation.perform,
      { authData, inputData: {} },
    );
    expect(choices.find((one) => one.id === sample.id).label).toContain(email);

    const decided = await appTester(
      App.creates.decide_affiliate.operation.perform,
      {
        authData,
        inputData: { affiliateId: sample.id, decision: "approve" },
      },
    );
    expect(decided.status).toBe("approved");
    await expect(
      appTester(App.creates.decide_affiliate.operation.perform, {
        authData,
        inputData: { affiliateId: sample.id, decision: "reject" },
      }),
    ).rejects.toThrow(/Reject only on pending applicants/);

    const found = await appTester(
      App.searches.find_affiliate.operation.perform,
      {
        authData,
        inputData: { email: email.toUpperCase() },
      },
    );
    expect(found).toEqual([
      expect.objectContaining({
        id: sample.id,
        status: "approved",
        programId: program.id,
      }),
    ]);

    const held = await appTester(
      App.triggers.held_commission.operation.perform,
      { authData, inputData: {} },
    );
    expect(Array.isArray(held)).toBe(true);

    await appTester(
      App.triggers.affiliate_created.operation.performUnsubscribe,
      {
        authData,
        subscribeData: { endpointId },
      },
    );
    const after = await withKey(
      "GET",
      `/v1/workspaces/${workspaceId}/webhooks`,
    );
    expect(
      after.endpoints.find((one) => one.id === endpointId),
    ).toBeUndefined();
    // Turning it off twice is fine.
    await appTester(
      App.triggers.affiliate_created.operation.performUnsubscribe,
      {
        authData,
        subscribeData: { endpointId },
      },
    );
  });
});
