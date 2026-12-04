import type { Metadata } from "next";
import type { ReactNode } from "react";

// A company's own domain (docs/custom-domains.md): its pages carry its
// name, not ours. The page sets the title once it knows the company.
export const metadata: Metadata = { title: { absolute: "Affiliate program" } };

export default function SiteDashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
