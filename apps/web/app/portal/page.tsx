"use client";

import { Portal } from "@/components/program/portal";
import { RequireSession } from "@/components/require-session";

export default function PortalPage() {
  return (
    <RequireSession>
      <Portal />
    </RequireSession>
  );
}
