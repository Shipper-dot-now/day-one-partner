/**
 * A five-field cron schedule (minute hour day-of-month month day-of-week),
 * always in UTC. Each field is `*`, a number, a range `a-b`, a step on
 * either (`*\/15`, `0-30/5`), or a comma-separated list of those. Day of
 * week runs 0 (Sunday) to 6. When both day fields are restricted, either
 * may match, as in classic cron.
 */
export type CronSchedule = {
  minute: ReadonlySet<number>;
  hour: ReadonlySet<number>;
  day: ReadonlySet<number>;
  month: ReadonlySet<number>;
  weekday: ReadonlySet<number>;
  dayRestricted: boolean;
  weekdayRestricted: boolean;
};

const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "weekday", min: 0, max: 6 },
] as const;

function parseNumber(text: string, field: (typeof FIELDS)[number]): number {
  if (!/^\d+$/.test(text)) throw new RangeError(`Bad ${field.name}: ${text}`);
  const value = Number(text);
  if (value < field.min || value > field.max) {
    throw new RangeError(
      `${field.name} ${value} is outside ${field.min}-${field.max}`,
    );
  }
  return value;
}

function parsePart(part: string, field: (typeof FIELDS)[number]): number[] {
  const [range = "", stepText] = part.split("/");
  const step = stepText === undefined ? 1 : parseNumber(stepText, field);
  if (step < 1) throw new RangeError(`Bad step in ${part}`);
  let from: number = field.min;
  let to: number = field.max;
  if (range !== "*") {
    const [a = "", b] = range.split("-");
    from = parseNumber(a, field);
    if (b !== undefined) to = parseNumber(b, field);
    // A lone number is just itself; `5/10` runs from 5 to the end.
    else if (stepText === undefined) to = from;
  }
  if (from > to) throw new RangeError(`Bad range ${part}`);
  const values: number[] = [];
  for (let value = from; value <= to; value += step) values.push(value);
  return values;
}

/** Parses a schedule like "15 3 * * *"; throws on anything malformed. */
export function parseCron(expression: string): CronSchedule {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new RangeError(`"${expression}" needs five fields`);
  }
  const [minute, hour, day, month, weekday] = FIELDS.map((field, i) => {
    const values = (fields[i] ?? "")
      .split(",")
      .flatMap((part) => parsePart(part, field));
    return new Set(values);
  });
  if (!minute || !hour || !day || !month || !weekday) {
    throw new RangeError(`"${expression}" needs five fields`);
  }
  return {
    minute,
    hour,
    day,
    month,
    weekday,
    dayRestricted: fields[2] !== "*",
    weekdayRestricted: fields[4] !== "*",
  };
}

/** Whether the schedule fires in the minute `at` falls in (UTC). */
export function cronMatches(schedule: CronSchedule, at: Date): boolean {
  if (!schedule.minute.has(at.getUTCMinutes())) return false;
  if (!schedule.hour.has(at.getUTCHours())) return false;
  if (!schedule.month.has(at.getUTCMonth() + 1)) return false;
  const day = schedule.day.has(at.getUTCDate());
  const weekday = schedule.weekday.has(at.getUTCDay());
  if (schedule.dayRestricted && schedule.weekdayRestricted)
    return day || weekday;
  return day && weekday;
}
