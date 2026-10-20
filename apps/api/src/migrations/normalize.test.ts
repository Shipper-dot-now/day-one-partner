import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { type NormalizeInput, normalizeExport } from "./normalize.ts";

const base: z.infer<typeof NormalizeInput> = {
  source: "rewardful",
  kind: "promoters",
  format: "json",
  content: "[]",
  mapping: {},
};
describe("competitor export normalization", () => {
  it("reads Rewardful nested links without changing tokens", () => {
    const result = normalizeExport({
      ...base,
      content: JSON.stringify([
        {
          id: "a1",
          first_name: "Ada",
          last_name: "Lovelace",
          email: "Ada@x.test",
          state: "active",
          links: [{ token: "ada", url: "https://acme.test/?via=ada" }],
        },
      ]),
    });
    expect(result.promoters[0]).toMatchObject({
      email: "ada@x.test",
      name: "Ada Lovelace",
      status: "approved",
      codes: ["ada"],
      links: ["https://acme.test/?via=ada"],
    });
  });
  it.each(["tolt", "firstpromoter", "dub"] as const)(
    "maps %s export columns explicitly",
    (source) => {
      const result = normalizeExport({
        ...base,
        source,
        format: "csv",
        content:
          '\ufeffpartner_id,email,name,status,my_code\r\na1,ada@x.test,"Ada, Lovelace",approved,ada\r\n',
        mapping: { codes: "my_code" },
      });
      expect(result.promoters[0]).toMatchObject({
        id: "a1",
        name: "Ada, Lovelace",
        codes: ["ada"],
      });
    },
  );
  it("requires prior commission history rather than guessing", () => {
    expect(() =>
      normalizeExport({
        ...base,
        kind: "customers",
        content: JSON.stringify([
          {
            id: "r1",
            affiliate_id: "a1",
            stripe_customer_id: "cus_123",
            created_at: "2025-01-01T00:00:00Z",
          },
        ]),
      }),
    ).toThrow("history must be supplied");
  });
  it("rejects malformed CSV, duplicate headers, unknown states and unsupported codes", () => {
    for (const content of ["id,email,email\na1,a,b", 'id,email\n"unclosed'])
      expect(() =>
        normalizeExport({ ...base, format: "csv", content }),
      ).toThrow();
    expect(() =>
      normalizeExport({
        ...base,
        content: JSON.stringify([
          {
            id: "a1",
            email: "ada@x.test",
            name: "Ada",
            status: "unexpected",
            codes: ["ada"],
          },
        ]),
      }),
    ).toThrow();
  });
  it("keeps amounts beyond Number precision exact and rejects decimal balances", () => {
    const content =
      "id,promoter_id,amount_minor,currency\nb1,a1,9007199254740993,USD";
    expect(
      normalizeExport({ ...base, kind: "balances", format: "csv", content })
        .balances[0]?.amount,
    ).toBe("9007199254740993");
    expect(() =>
      normalizeExport({
        ...base,
        kind: "balances",
        format: "csv",
        content: content.replace("9007199254740993", "12.50"),
      }),
    ).toThrow();
  });
});
