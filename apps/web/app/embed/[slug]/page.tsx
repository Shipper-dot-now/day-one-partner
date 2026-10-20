"use client";

import { useParams } from "next/navigation";
import { EmbedView } from "@/components/embed/embed-view";

export default function EmbedPage() {
  const { slug } = useParams<{ slug: string }>();
  return <EmbedView slug={slug} />;
}
