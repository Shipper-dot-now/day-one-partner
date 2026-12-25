const authentication = require("./authentication");
const { addApiKey, handleErrors } = require("./middleware");

const affiliates = require("./triggers/affiliates");
const commissions = require("./triggers/commissions");
const payouts = require("./triggers/payouts");
const program = require("./triggers/program");
const choices = require("./triggers/choices");
const decideAffiliate = require("./creates/decide_affiliate");
const reviewCommission = require("./creates/review_commission");
const findAffiliate = require("./searches/find_affiliate");

const byKey = (operations) =>
  Object.fromEntries(operations.map((operation) => [operation.key, operation]));

module.exports = {
  version: require("./package.json").version,
  platformVersion: require("zapier-platform-core").version,

  authentication,
  // Inputs reach perform as entered; empty ones are checked there.
  flags: { cleanInputData: false },
  beforeRequest: [addApiKey],
  afterResponse: [handleErrors],

  triggers: byKey([
    affiliates.created,
    affiliates.updated,
    commissions.created,
    commissions.updated,
    payouts.paid,
    payouts.undone,
    program,
    choices.affiliate,
    choices.heldCommission,
  ]),
  creates: byKey([decideAffiliate, reviewCommission]),
  searches: byKey([findAffiliate]),
};
