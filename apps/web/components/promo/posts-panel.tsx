"use client";

import type { Schemas } from "@dop/api-client";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PostForm } from "./post-form";
import { useDeletePost, usePosts } from "./queries";

type Post = Schemas["PromoPost"];
type Ref = { workspaceId: string; programId: string };

function PostRow({
  post,
  canManage,
  programRef,
  websiteUrl,
}: {
  post: Post;
  canManage: boolean;
  programRef: Ref;
  websiteUrl: string;
}) {
  const [editing, setEditing] = useState(false);
  const remove = useDeletePost(programRef);
  if (editing) {
    return (
      <li className="py-4">
        <PostForm
          {...programRef}
          websiteUrl={websiteUrl}
          post={post}
          onDone={() => setEditing(false)}
        />
      </li>
    );
  }
  return (
    <li className="flex items-start gap-3 py-4">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium text-sm">{post.title}</p>
        <p className="whitespace-pre-wrap text-muted-foreground text-sm">
          {post.body}
        </p>
      </div>
      {canManage && (
        <div className="flex gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Edit ${post.title}`}
            onClick={() => setEditing(true)}
          >
            <PencilIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Remove ${post.title}`}
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(post.id, {
                onSuccess: () => toast.success("Post removed"),
                onError: () => toast.error("Couldn't remove the post."),
              })
            }
          >
            <Trash2Icon />
          </Button>
        </div>
      )}
    </li>
  );
}

/** The company's ready-made posts, which affiliates copy from their portal. */
export function PostsPanel({
  canManage,
  websiteUrl,
  ...programRef
}: Ref & { canManage: boolean; websiteUrl: string }) {
  const { data: posts, isPending, isError } = usePosts(programRef);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Promo posts</CardTitle>
        <CardDescription>
          Ready-made posts your affiliates can copy and share, each with their
          own link filled in.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {isPending && <Skeleton className="h-24 w-full" />}
        {isError && (
          <p className="text-destructive text-sm">
            Posts couldn't load. Try again in a moment.
          </p>
        )}
        {posts && posts.length === 0 && (
          <p className="text-muted-foreground text-sm">No posts yet.</p>
        )}
        {posts && posts.length > 0 && (
          <ul className="divide-y">
            {posts.map((post) => (
              <PostRow
                key={post.id}
                post={post}
                canManage={canManage}
                programRef={programRef}
                websiteUrl={websiteUrl}
              />
            ))}
          </ul>
        )}
        {canManage && (
          <div className="space-y-3 border-t pt-6">
            <h3 className="font-medium text-sm">Add a post</h3>
            <PostForm {...programRef} websiteUrl={websiteUrl} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
