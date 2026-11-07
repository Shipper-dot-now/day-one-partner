const KEY = "dop:last-workspace";

/**
 * The workspace to open: the one last opened in this browser while it's
 * still one of theirs, otherwise the first.
 */
export function pickWorkspace<T extends { id: string }>(
  workspaces: readonly T[],
  remembered: string | null,
): T | undefined {
  return (
    workspaces.find((workspace) => workspace.id === remembered) ?? workspaces[0]
  );
}

/** The workspace last opened in this browser, if storage allows. */
export function lastWorkspace(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberWorkspace(workspaceId: string) {
  try {
    window.localStorage.setItem(KEY, workspaceId);
  } catch {
    // Storage can be off (private windows); the first workspace opens then.
  }
}
