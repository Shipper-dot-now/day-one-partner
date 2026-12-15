"use client";

import { useEffect, useState } from "react";

/**
 * The tracking script tag for this workspace. The script is served through
 * this dashboard's own address, which is only known in the browser.
 */
export function useTrackingSnippet(workspaceId: string): string {
  const origin = useDashboardOrigin();
  return `<script src="${origin}/t.js" data-key="${workspaceId}" defer></script>`;
}

/** This dashboard's address, which serves the script and its endpoints. */
export function useDashboardOrigin(): string {
  const [origin, setOrigin] = useState("https://app.dayonepartner.com");
  useEffect(() => setOrigin(window.location.origin), []);
  return origin;
}
