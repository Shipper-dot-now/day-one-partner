"use client";

import { useEffect, useState } from "react";

/**
 * The tracking script tag for this workspace. The script is served through
 * this dashboard's own address, which is only known in the browser.
 */
export function useTrackingSnippet(workspaceId: string): string {
  const [origin, setOrigin] = useState("https://app.dayonepartner.com");
  useEffect(() => setOrigin(window.location.origin), []);
  return `<script src="${origin}/t.js" data-key="${workspaceId}" defer></script>`;
}
