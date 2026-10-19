"use client";

import { useParams } from "next/navigation";
import { Brand } from "@/components/brand";
import { JoinPanel } from "@/components/program/join-panel";

export default function JoinPage() {
  const { slug } = useParams<{ slug: string }>();
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-8 p-6">
      <Brand />
      <JoinPanel slug={slug} />
    </div>
  );
}
