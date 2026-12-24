// A batch can span many files. Keep each statement below the driver's
// parameter limit, with all groups in the same money transaction.
export function* payoutGroups<T>(rows: T[]) {
  const size = 1000;
  for (let i = 0; i < rows.length; i += size) yield rows.slice(i, i + size);
}
