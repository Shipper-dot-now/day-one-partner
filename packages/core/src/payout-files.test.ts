import { describe, expect, it } from "vitest";
import { money } from "./money.ts";
import { type PayoutLine, payableAmount, payoutFile } from "./payout-files.ts";

const line = (overrides: Partial<PayoutLine> = {}): PayoutLine => ({
  id: "po_1",
  method: "paypal",
  recipientName: "Sam Affiliate",
  recipientEmail: "sam@example.test",
  amount: money(12_345n, "USD"),
  ...overrides,
});

const file = (
  format: "csv" | "paypal" | "wise",
  lines: PayoutLine[],
  currency = "USD",
) =>
  payoutFile({
    format,
    currency,
    lines,
    note: "Acme Partners commissions",
    date: "2026-10-21",
  });

describe("payableAmount", () => {
  it("pays forints and Taiwan dollars through PayPal in whole units", () => {
    expect(payableAmount("paypal", money(123_456n, "HUF"))).toEqual(
      money(123_400n, "HUF"),
    );
    expect(payableAmount("paypal", money(99n, "TWD"))).toEqual(
      money(0n, "TWD"),
    );
  });

  it("pays everything else as it is", () => {
    expect(payableAmount("wise", money(123_456n, "HUF"))).toEqual(
      money(123_456n, "HUF"),
    );
    expect(payableAmount("paypal", money(12_345n, "USD"))).toEqual(
      money(12_345n, "USD"),
    );
  });
});

describe("payoutFile", () => {
  it("writes a plain CSV of everyone, with a header", () => {
    const result = file("csv", [
      line(),
      line({ id: "po_2", method: "wise", recipientEmail: "kim@example.test" }),
    ]);
    expect(result.fileName).toBe("payouts-2026-10-21-USD.csv");
    expect(result.rows).toBe(2);
    expect(result.body).toBe(
      "Name,Email,Method,Amount,Currency,Payout ID\r\n" +
        "Sam Affiliate,sam@example.test,PayPal,123.45,USD,po_1\r\n" +
        "Sam Affiliate,kim@example.test,Wise,123.45,USD,po_2\r\n",
    );
  });

  it("writes PayPal's headerless upload file with only PayPal recipients", () => {
    const result = file("paypal", [
      line(),
      line({ id: "po_2", method: "wise" }),
    ]);
    expect(result.fileName).toBe("paypal-payouts-2026-10-21-USD.csv");
    expect(result.rows).toBe(1);
    expect(result.body).toBe(
      "sam@example.test,123.45,USD,,Acme Partners commissions,PAYPAL\r\n",
    );
  });

  it("lists managed payouts in the CSV only, never in a file to pay from", () => {
    const managed = line({ id: "po_3", method: "managed" });
    expect(file("csv", [managed]).body).toContain("Managed payouts");
    expect(file("paypal", [line(), managed]).rows).toBe(1);
    expect(file("wise", [managed]).rows).toBe(0);
  });

  it("uses a quoted decimal comma for PayPal's euro and real amounts", () => {
    const result = file(
      "paypal",
      [line({ amount: money(10_050n, "EUR") })],
      "EUR",
    );
    expect(result.body).toContain(',"100,50",EUR,');
  });

  it("writes Wise's batch template with only Wise recipients", () => {
    const result = file("wise", [line(), line({ id: "po_2", method: "wise" })]);
    expect(result.fileName).toBe("wise-batch-2026-10-21-USD.csv");
    expect(result.body).toBe(
      "Name,recipientEmail,sourceCurrency,targetCurrency,amountCurrency,Amount\r\n" +
        "Sam Affiliate,sam@example.test,USD,USD,target,123.45\r\n",
    );
  });

  it("respects each currency's decimal places", () => {
    const yen = file("csv", [line({ amount: money(5_000n, "JPY") })], "JPY");
    expect(yen.body).toContain(",5000,JPY,");
  });

  it("quotes commas and quotes, and keeps names from running as formulas", () => {
    const result = file("csv", [
      line({ recipientName: '=HYPERLINK("x"), Inc' }),
      line({ id: "po_2", recipientName: "@SUM(A1)" }),
    ]);
    expect(result.body).toContain(`"'=HYPERLINK(""x""), Inc",`);
    expect(result.body).toContain("'@SUM(A1),");
  });

  it("refuses a payout in another currency", () => {
    expect(() =>
      file("csv", [line({ amount: money(100n, "EUR") })], "USD"),
    ).toThrow("is in EUR, not USD");
  });

  it("refuses more rows than the provider accepts", () => {
    const many = Array.from({ length: 1_001 }, (_, i) =>
      line({ id: `po_${i}`, method: "wise" }),
    );
    expect(() => file("wise", many)).toThrow(RangeError);
    expect(file("csv", many).rows).toBe(1_001);
  });
});
