"use client";

import type { Schemas } from "@dop/api-client";
import { fillPost } from "@dop/core";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

function PostCard({ title, text }: { title: string; text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it yourself.");
    }
  }
  return (
    <li className="space-y-2 rounded-lg border bg-muted/50 p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-sm">{title}</p>
        <Button size="sm" variant="outline" onClick={() => void copy()}>
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="whitespace-pre-wrap wrap-break-word text-sm">{text}</p>
    </li>
  );
}

/** The company's ready-made posts, with the affiliate's link filled in. */
export function PromoterPosts({
  posts,
  link,
}: {
  posts: Schemas["PromoPost"][];
  link: string;
}) {
  if (posts.length === 0) return null;
  return (
    <div className="space-y-3">
      <h3 className="font-medium text-sm">Ready-made posts</h3>
      <ul className="space-y-3">
        {posts.map((post) => (
          <PostCard
            key={post.id}
            title={post.title}
            text={fillPost(post.body, link)}
          />
        ))}
      </ul>
    </div>
  );
}
