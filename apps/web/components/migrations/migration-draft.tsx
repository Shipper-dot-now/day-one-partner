"use client";
import { useEffect, useRef } from "react";
import { type MigrationValues, migrationSettingsSchema } from "./values";
export function rememberMigrationSettings(
  workspaceId: string,
  values: MigrationValues,
) {
  const settings = migrationSettingsSchema.safeParse(values);
  if (!settings.success) return;
  try {
    localStorage.setItem(
      `dop:migration:${workspaceId}`,
      JSON.stringify(settings.data),
    );
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
}
export function MigrationDraft({
  workspaceId,
  restore,
}: {
  workspaceId: string;
  restore: (values: Partial<MigrationValues>) => void;
}) {
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const saved = localStorage.getItem(`dop:migration:${workspaceId}`);
      if (saved) {
        const parsed = migrationSettingsSchema.safeParse(JSON.parse(saved));
        if (parsed.success) restore(parsed.data);
      }
    } catch {
      /* Files and credentials are never persisted here. */
    }
  }, [workspaceId, restore]);
  return null;
}
