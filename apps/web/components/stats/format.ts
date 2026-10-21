const whole = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
});
const shortDay = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function formatCount(value: number): string {
  return whole.format(value);
}

/** "12.5%", or a dash before there's anything to divide by. */
export function formatRate(rate: number | null): string {
  return rate === null ? "—" : percent.format(rate);
}

/** "Oct 19" for "2026-10-19". The day is already local; don't shift it. */
export function formatDay(day: string): string {
  return shortDay.format(new Date(`${day}T00:00:00Z`));
}
