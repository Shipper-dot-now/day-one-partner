"use client";

import { useParams } from "next/navigation";
import { SiteProgramPage } from "@/components/site/site-pages";

export default function ApplyProgramPage() {
  const { slug } = useParams<{ slug: string }>();
  return <SiteProgramPage slug={slug} />;
}
