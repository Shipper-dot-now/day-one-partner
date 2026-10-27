/**
 * The env file with these values set: a line already setting one is
 * replaced in place, a commented-out example is left alone, and the rest
 * are added at the end under a heading. Nothing else changes.
 */
export function setEnvValues(
  text: string,
  values: Record<string, string>,
): string {
  const pending = new Map(Object.entries(values));
  const lines = text.split("\n").map((line) => {
    const key = /^([A-Z0-9_]+)=/.exec(line)?.[1];
    if (!key || !pending.has(key)) return line;
    const value = pending.get(key);
    pending.delete(key);
    return `${key}=${value}`;
  });
  if (pending.size === 0) return lines.join("\n");
  const body = lines.join("\n").replace(/\n*$/, "");
  const added = [...pending].map(([key, value]) => `${key}=${value}`);
  return `${body}\n\n# Added by pnpm stripe:setup\n${added.join("\n")}\n`;
}
