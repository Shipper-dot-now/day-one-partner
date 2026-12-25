const {
  asSample,
  hookTrigger,
  inProgram,
  programFilter,
  programs,
} = require("../lib/hooks");
const { inWorkspace } = require("../lib/api");
const samples = require("../lib/samples");

/** The newest affiliates of the chosen program, or of each program. */
async function recentAffiliates(z, bundle, type, params = {}) {
  const chosen = bundle.inputData.programId;
  const ids = chosen
    ? [chosen]
    : (await programs(z, bundle)).map((program) => program.id);
  const found = [];
  for (const programId of ids.slice(0, 5)) {
    const page = await inWorkspace(z, bundle, {
      method: "GET",
      path: `/programs/${encodeURIComponent(programId)}/affiliates`,
      params: { limit: 3, ...params },
    });
    found.push(
      ...page.affiliates.map((affiliate) =>
        asSample(type, { ...affiliate, programId }),
      ),
    );
  }
  return found.sort((a, b) => (a.appliedAt < b.appliedAt ? 1 : -1)).slice(0, 3);
}

const STATUSES = {
  approved: "Approved",
  rejected: "Rejected",
  suspended: "Suspended",
  pending: "Pending",
};

const created = hookTrigger({
  key: "affiliate_created",
  noun: "Affiliate",
  label: "New Affiliate Application",
  description:
    "Triggers when someone applies to or joins one of your affiliate programs.",
  eventTypes: ["affiliate.created"],
  inputFields: [programFilter],
  accept: inProgram,
  list: (z, bundle) => recentAffiliates(z, bundle, "affiliate.created"),
  sample: { ...samples.affiliate, event: samples.event("affiliate.created") },
});

const updated = hookTrigger({
  key: "affiliate_updated",
  noun: "Affiliate",
  label: "Affiliate Approved, Rejected or Changed",
  description:
    "Triggers when you approve, reject or suspend an affiliate, or set or remove their custom commission rate.",
  eventTypes: ["affiliate.updated"],
  inputFields: [
    programFilter,
    {
      key: "status",
      label: "Status",
      choices: STATUSES,
      required: false,
      helpText:
        "Only when the affiliate now has this status, such as Approved. Leave empty for every change.",
    },
  ],
  accept: (item, inputData) =>
    inProgram(item, inputData) &&
    (!inputData.status || item.status === inputData.status),
  list: (z, bundle) =>
    recentAffiliates(
      z,
      bundle,
      "affiliate.updated",
      bundle.inputData.status ? { status: bundle.inputData.status } : {},
    ),
  sample: {
    ...samples.affiliate,
    status: "approved",
    decidedAt: "2026-11-08T10:00:00.000Z",
    event: samples.event("affiliate.updated"),
  },
});

module.exports = { created, updated, recentAffiliates, STATUSES };
