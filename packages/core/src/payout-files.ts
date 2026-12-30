import { csvPlain, csvRows, csvText } from "./csv.ts";
import { toDecimalString } from "./currency.ts";
import type { Money } from "./money.ts";

export const PAYOUT_FILE_FORMATS = ["csv", "paypal", "wise"] as const;
export type PayoutFileFormat = (typeof PAYOUT_FILE_FORMATS)[number];

export type PayoutLine = {
  /** Our payout id, so the company can match its records to ours. */
  id: string;
  /** managed: paid by managed payouts, listed in the CSV only. */
  method: "paypal" | "wise" | "managed";
  recipientName: string;
  recipientEmail: string;
  amount: Money;
};

export type PayoutFile = { fileName: string; body: string; rows: number };

/** PayPal Payouts web uploads and Wise batches each have a row limit. */
export const PAYOUT_FILE_MAX_ROWS: Record<PayoutFileFormat, number> = {
  csv: Number.POSITIVE_INFINITY,
  paypal: 5_000,
  wise: 1_000,
};

const PAYPAL_NOTE_MAX = 400;
/** PayPal expects a decimal comma for these, quoted in the file. */
const PAYPAL_COMMA_CURRENCIES = new Set(["EUR", "BRL"]);
/** Currencies Stripe counts in hundredths but PayPal pays only whole. */
const PAYPAL_WHOLE_CURRENCIES = new Set(["HUF", "TWD"]);

/**
 * What a payout can send by this method: all of it, except that PayPal
 * pays forints and Taiwan dollars in whole units only, so the fraction
 * waits on the affiliate's balance for a later payout.
 */
export function payableAmount(method: string, due: Money): Money {
  if (method !== "paypal" || !PAYPAL_WHOLE_CURRENCIES.has(due.currency)) {
    return due;
  }
  return { amount: due.amount - (due.amount % 100n), currency: due.currency };
}

/**
 * An amount as PayPal's Payouts API takes it: a decimal string in major
 * units ("25.00", "500" for yen), with forints and Taiwan dollars in whole
 * units (payableAmount has already dropped their fraction).
 */
export function paypalApiAmount(amount: Money): string {
  if (PAYPAL_WHOLE_CURRENCIES.has(amount.currency))
    return (amount.amount / 100n).toString();
  return toDecimalString(amount);
}

const text = csvText;
const plain = csvPlain;
const csv = csvRows;

function paypalAmount(amount: Money): string {
  const decimal = toDecimalString(amount);
  return PAYPAL_COMMA_CURRENCIES.has(amount.currency)
    ? plain(decimal.replace(".", ","))
    : decimal;
}

const METHOD_LABELS = {
  paypal: "PayPal",
  wise: "Wise",
  managed: "Managed payouts",
} as const;

/** Any spreadsheet or bank: everyone in the batch, with a header row. */
function plainCsv(lines: PayoutLine[]): string {
  return csv([
    ["Name", "Email", "Method", "Amount", "Currency", "Payout ID"],
    ...lines.map((line) => [
      text(line.recipientName),
      text(line.recipientEmail),
      METHOD_LABELS[line.method],
      toDecimalString(line.amount),
      line.amount.currency,
      line.id,
    ]),
  ]);
}

/**
 * PayPal Payouts "upload a payment file": no header, columns by position:
 * recipient, amount, currency, customer id (unused), note, wallet.
 */
function paypalCsv(lines: PayoutLine[], note: string): string {
  const memo = text(note.slice(0, PAYPAL_NOTE_MAX));
  return csv(
    lines.map((line) => [
      text(line.recipientEmail),
      paypalAmount(line.amount),
      line.amount.currency,
      "",
      memo,
      "PAYPAL",
    ]),
  );
}

/**
 * Wise batch payments to email recipients. Wise reads columns by header
 * name; `target` means each affiliate receives the exact amount.
 */
function wiseCsv(lines: PayoutLine[]): string {
  return csv([
    [
      "Name",
      "recipientEmail",
      "sourceCurrency",
      "targetCurrency",
      "amountCurrency",
      "Amount",
    ],
    ...lines.map((line) => [
      text(line.recipientName),
      text(line.recipientEmail),
      line.amount.currency,
      line.amount.currency,
      "target",
      toDecimalString(line.amount),
    ]),
  ]);
}

/**
 * A file to pay one currency's payouts with. PayPal and Wise files hold
 * only the affiliates who chose that method; the plain CSV holds everyone.
 * Throws if a line is in another currency or the provider's row limit is
 * exceeded, since either would make the upload fail or pay the wrong amount.
 */
export function payoutFile(input: {
  format: PayoutFileFormat;
  currency: string;
  lines: PayoutLine[];
  /** Shown to PayPal recipients, e.g. "Acme Partners commissions". */
  note: string;
  /** The day the batch was made, YYYY-MM-DD, for the file name. */
  date: string;
}): PayoutFile {
  const { format, currency } = input;
  const wrong = input.lines.find((line) => line.amount.currency !== currency);
  if (wrong) {
    throw new Error(
      `Payout ${wrong.id} is in ${wrong.amount.currency}, not ${currency}`,
    );
  }
  const lines =
    format === "csv"
      ? input.lines
      : input.lines.filter((line) => line.method === format);
  if (lines.length > PAYOUT_FILE_MAX_ROWS[format]) {
    throw new RangeError(
      `${format} files take at most ${PAYOUT_FILE_MAX_ROWS[format]} payouts`,
    );
  }
  const { build, prefix } = FORMATS[format];
  return {
    fileName: `${prefix}-${input.date}-${currency}.csv`,
    body: build(lines, input.note),
    rows: lines.length,
  };
}

const FORMATS: Record<
  PayoutFileFormat,
  { build: (lines: PayoutLine[], note: string) => string; prefix: string }
> = {
  csv: { build: plainCsv, prefix: "payouts" },
  paypal: { build: paypalCsv, prefix: "paypal-payouts" },
  wise: { build: wiseCsv, prefix: "wise-batch" },
};
