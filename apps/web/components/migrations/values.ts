import { z } from "zod";
export const sourceOptions = [
  { value: "tolt", label: "Tolt" },
  { value: "rewardful", label: "Rewardful" },
  { value: "firstpromoter", label: "FirstPromoter" },
  { value: "dub", label: "Dub" },
] as const;
export const migrationSettingsSchema = z.object({
  source: z.enum(["tolt", "rewardful", "firstpromoter", "dub"]),
  sourceAccount: z.string().trim().max(200),
  programId: z.uuid("Choose a program."),
  mode: z.enum(["test", "live"]),
  cutoverAt: z.iso.datetime({
    offset: true,
    error: "Choose a cutover date and time.",
  }),
});
export const migrationFormSchema = migrationSettingsSchema
  .extend({
    promoters: z.string().max(1_000_000),
    customers: z.string().max(1_000_000),
    balances: z.string().max(1_000_000),
    mapping: z.string(),
  })
  .refine(
    (value) => value.promoters || value.customers || value.balances,
    "Choose at least one export file.",
  );
export const columnMappings = z.object({
  promoters: z.record(z.string(), z.string()).optional(),
  customers: z.record(z.string(), z.string()).optional(),
  balances: z.record(z.string(), z.string()).optional(),
});
export type MigrationValues = z.infer<typeof migrationFormSchema>;
export const initialValues: MigrationValues = {
  source: "rewardful",
  sourceAccount: "primary",
  programId: "",
  mode: "test",
  cutoverAt: "",
  promoters: "",
  customers: "",
  balances: "",
  mapping: "{}",
};
