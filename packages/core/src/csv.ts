/**
 * Quotes a CSV field when it needs it (RFC 4180). Text a person or another
 * system typed (`typed`) is also kept from running as a spreadsheet formula
 * when someone opens the file: a leading =, +, -, @, tab or carriage return
 * gets an apostrophe. Numbers and values we generate ourselves stay as they
 * are, so a negative amount still reads as a number.
 */
export function csvField(value: string, { typed }: { typed: boolean }): string {
  const safe = typed && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Text from outside: names, emails, codes, provider IDs. */
export const csvText = (value: string) => csvField(value, { typed: true });

/** Our own values: numbers, dates, IDs, enums. */
export const csvPlain = (value: string) => csvField(value, { typed: false });

/** Rows of already-escaped fields, each ended with CRLF. */
export const csvRows = (rows: string[][]) =>
  rows.map((row) => `${row.join(",")}\r\n`).join("");
