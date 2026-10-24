"use client";

import { useCallback, useEffect, useState } from "react";

const keyFor = (workspaceId: string) => `dop:setup-skipped:${workspaceId}`;

function read(workspaceId: string): string[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(keyFor(workspaceId)) ?? "[]",
    );
    return Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function write(workspaceId: string, ids: string[]) {
  try {
    window.localStorage.setItem(keyFor(workspaceId), JSON.stringify(ids));
  } catch {
    // Storage can be off (private windows); skipping then lasts this visit.
  }
}

/**
 * Setup steps this person chose to skip in this workspace. A convenience
 * kept in the browser: skipping only hides a nudge, it never changes data.
 */
export function useSkippedSteps(workspaceId: string) {
  const [skipped, setSkipped] = useState<string[]>([]);
  // Read after mounting, so the server render and first paint agree.
  useEffect(() => setSkipped(read(workspaceId)), [workspaceId]);

  const update = useCallback(
    (change: (ids: string[]) => string[]) =>
      setSkipped((current) => {
        const next = change(current);
        write(workspaceId, next);
        return next;
      }),
    [workspaceId],
  );
  const skip = useCallback(
    (id: string) => update((ids) => [...new Set([...ids, id])]),
    [update],
  );
  const unskip = useCallback(
    (id: string) => update((ids) => ids.filter((other) => other !== id)),
    [update],
  );
  return { skipped: new Set(skipped), skip, unskip };
}
