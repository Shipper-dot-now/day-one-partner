import * as Alchemy from "alchemy";
import * as Cloudflare from "alchemy/Cloudflare";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { previewHostnames, workersSubdomain } from "./src/stages.ts";

// The Cloudflare Access login in front of every non-production dashboard
// (staging and PR previews), which hold copies of real data. Its own stack,
// deployed once (`pnpm deploy:access`), so it exists before any preview
// does and destroying a preview can never remove it. CI checks after every
// preview deploy that the gate answers.
export default Alchemy.Stack(
  "dop-access",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const emails = (yield* Config.String("ACCESS_ALLOWED_EMAILS"))
      .split(",")
      .map((email) => email.trim())
      .filter(Boolean);
    if (emails.length === 0) {
      return yield* Effect.die(
        new Error(
          "Set ACCESS_ALLOWED_EMAILS to the team's emails, comma-separated",
        ),
      );
    }
    const hostnames = previewHostnames(yield* workersSubdomain);
    const team = yield* Cloudflare.Access.Policy("Team", {
      name: "Day One Partner team",
      decision: "allow",
      include: emails.map((email) => ({ email })),
    });
    const application = yield* Cloudflare.Access.Application("Previews", {
      type: "self_hosted",
      name: "Day One Partner previews",
      domain: hostnames,
      policies: [team.policyId],
    });
    return { hostnames, aud: application.aud };
  }),
);
