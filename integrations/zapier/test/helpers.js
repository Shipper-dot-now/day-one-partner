const nock = require("nock");
const zapier = require("zapier-platform-core");
const App = require("../index");

const appTester = zapier.createAppTester(App);
zapier.tools.env.inject();

const SERVER = "https://app.dayonepartner.com";
const WS = "org_test123";
const KEY = "dop_api_testkey";
const authData = { apiKey: KEY };
const credential = {
  kind: "api_key",
  workspace: { id: WS, name: "Acme" },
  user: { name: "Olu Owner", email: "olu@example.com" },
};
const PROGRAM = "019a5c4e-0000-7000-8000-0000000000a1";
const OTHER_PROGRAM = "019a5c4e-0000-7000-8000-0000000000b2";

/** The API, answering /v1/credential for the test key only. */
function api() {
  return nock(SERVER, { reqheaders: { authorization: `Bearer ${KEY}` } })
    .get("/v1/credential")
    .reply(200, credential);
}

const affiliate = (overrides = {}) => ({
  id: "019a5c4e-0000-7000-8000-000000000001",
  name: "Dana Rivers",
  email: "Dana@Example.com",
  status: "pending",
  applicationNote: null,
  codes: ["dana"],
  appliedAt: "2026-11-07T08:10:19.000Z",
  decidedAt: null,
  commission: null,
  ...overrides,
});

const event = (type, data) => ({
  id: "019a5c4e-8f0b-7c55-b0d4-2f8e7d9b1a33",
  type,
  createdAt: "2026-11-07T08:10:19.000Z",
  workspaceId: WS,
  livemode: true,
  data,
});

/** Every test: no real network, and every mocked request used. */
function useNock() {
  beforeEach(() => nock.disableNetConnect());
  afterEach(() => {
    expect(nock.pendingMocks()).toEqual([]);
    nock.cleanAll();
    nock.enableNetConnect();
  });
}

module.exports = {
  App,
  appTester,
  api,
  authData,
  credential,
  affiliate,
  event,
  nock,
  useNock,
  KEY,
  OTHER_PROGRAM,
  PROGRAM,
  SERVER,
  WS,
};
