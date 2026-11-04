type Program = { id: string; affiliates: number };

/**
 * Which program the program pages show: the one asked for, else the one
 * with the most affiliates (the oldest of those), so a program brought in
 * by an import comes before an empty one the workspace started with.
 */
export function chooseProgram<T extends Program>(
  programs: readonly T[],
  requested: string | null,
): T | undefined {
  const asked = programs.find((program) => program.id === requested);
  if (asked) return asked;
  let chosen: T | undefined;
  for (const program of programs)
    if (!chosen || program.affiliates > chosen.affiliates) chosen = program;
  return chosen;
}
