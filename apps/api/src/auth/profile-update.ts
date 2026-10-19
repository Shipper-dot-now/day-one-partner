import { APIError, createAuthMiddleware } from "better-auth/api";
import { z } from "zod";

const profileUpdate = z.object({
  name: z.string().trim().min(1).max(100),
});

/** Validate names before Better Auth persists profile or organization changes. */
export const validateProfileUpdate = createAuthMiddleware((ctx) => {
  const data = ctx.path === "/organization/update" ? ctx.body?.data : ctx.body;
  if (
    !["/update-user", "/organization/update"].includes(ctx.path) ||
    data?.name === undefined
  ) {
    return Promise.resolve();
  }
  const result = profileUpdate.safeParse(data);
  if (!result.success) {
    throw new APIError("BAD_REQUEST", {
      message: "Enter a name between 1 and 100 characters.",
    });
  }
  data.name = result.data.name;
  return Promise.resolve();
});
