import { OpenAPIHono } from "@hono/zod-openapi";
import {
  announcementJson,
  audienceOf,
  findSubscription,
  listAnnouncements,
  sendAnnouncement,
  setSubscription,
} from "../announcements/store.ts";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { announcementContracts } from "./announcement-contracts.ts";

const noProgram = { error: "program_not_found" } as const;
const unknownLink = { error: "subscription_not_found" } as const;

/**
 * A company's announcements: messages emailed to its approved affiliates
 * (docs/email.md). Members see what was sent; owners and admins send,
 * as can API keys and agents acting for them. The stop link's routes are
 * public: the token in the email is the only key.
 */
export function announcementRoutes(deps: AppDeps) {
  const { db } = deps;
  const routes = announcementContracts({
    members: requireWorkspace(db, ["owner", "admin", "member"]),
    managers: requireWorkspace(db, ["owner", "admin"]),
  });
  const sendDeps = { ...deps, webUrl: deps.urls.web };

  return new OpenAPIHono<AppEnv>()
    .openapi(routes.list, async (c) =>
      c.json(
        { announcements: await listAnnouncements(db, c.get("workspace").id) },
        200,
      ),
    )
    .openapi(routes.audience, async (c) => {
      const recipients = await audienceOf(
        db,
        c.get("workspace").id,
        c.req.valid("query").programId ?? null,
      );
      if (recipients === null) return c.json(noProgram, 404);
      return c.json({ recipients }, 200);
    })
    .openapi(routes.send, async (c) => {
      const { user } = c.get("session");
      const result = await sendAnnouncement(
        sendDeps,
        {
          workspaceId: c.get("workspace").id,
          sender: { id: user.id, email: user.email, name: user.name },
        },
        c.req.valid("json"),
      );
      if (result.ok) {
        const { announcement, programName, recipients } = result;
        return c.json(
          {
            announcement: announcement
              ? announcementJson(announcement, programName, user.name)
              : null,
            recipients,
          },
          202,
        );
      }
      if (result.reason === "rate_limited") {
        c.header("Retry-After", String(result.retryAfter));
        return c.json(
          {
            error: "rate_limited",
            problems: [
              "You've sent the most announcements allowed for now. Try again later.",
            ],
          },
          429,
        );
      }
      if (result.reason === "program_not_found") return c.json(noProgram, 404);
      return c.json(
        {
          error: "no_recipients",
          problems: ["No approved affiliates would get this announcement."],
        },
        409,
      );
    })
    .openapi(routes.subscription, async (c) => {
      const found = await findSubscription(db, c.req.valid("query").token);
      return found ? c.json(found, 200) : c.json(unknownLink, 404);
    })
    .openapi(routes.setSubscription, async (c) => {
      const { token, subscribed } = c.req.valid("json");
      const found = await setSubscription(db, token, subscribed);
      return found ? c.json(found, 200) : c.json(unknownLink, 404);
    });
}
