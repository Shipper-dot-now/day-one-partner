import { z } from "zod";

/** Mirrors the API's Better Auth password rules. */
export const passwordSchema = z
  .string()
  .min(10, "Use at least 10 characters.")
  .max(128, "Use at most 128 characters.");
