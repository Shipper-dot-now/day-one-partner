"use client";

import {
  fillPost,
  LINK_PLACEHOLDER,
  POST_BODY_MAX,
  POST_TITLE_MAX,
  referralLink,
} from "@dop/core";
import { revalidateLogic } from "@tanstack/react-form";
import { LinkIcon } from "lucide-react";
import { type RefObject, useRef } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { type PostContent, useSavePost } from "./queries";

const postSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give the post a short name.")
    .max(POST_TITLE_MAX, `Keep the name under ${POST_TITLE_MAX} characters.`),
  body: z
    .string()
    .trim()
    .min(1, "Write what affiliates will share.")
    .max(POST_BODY_MAX, `Keep the post under ${POST_BODY_MAX} characters.`),
});

const empty: PostContent = { title: "", body: "" };

type Selection = { start: number; end: number };

/**
 * `body` with {link} at the last cursor position (the end, if the company
 * never put one in the text), spaced from the words around it.
 */
function withPlaceholder(
  body: string,
  selection: Selection | null,
): { body: string; cursor: number } {
  const start = Math.min(selection?.start ?? body.length, body.length);
  const end = Math.min(selection?.end ?? body.length, body.length);
  const before = body.slice(0, start);
  const after = body.slice(end);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const trail = after && !/^\s/.test(after) ? " " : "";
  const inserted = `${lead}${LINK_PLACEHOLDER}${trail}`;
  return {
    body: before + inserted + after,
    cursor: start + lead.length + LINK_PLACEHOLDER.length,
  };
}

function focusAt(ref: RefObject<HTMLTextAreaElement | null>, cursor: number) {
  requestAnimationFrame(() => {
    ref.current?.focus();
    ref.current?.setSelectionRange(cursor, cursor);
  });
}

/** How the post reads once an affiliate shares it. */
function Preview({ body, websiteUrl }: { body: string; websiteUrl: string }) {
  if (!body.trim()) return null;
  return (
    <div className="space-y-1 rounded-lg border border-dashed p-3">
      <p className="text-muted-foreground text-xs">Affiliates will share:</p>
      <p className="whitespace-pre-wrap wrap-break-word text-sm">
        {fillPost(body, referralLink(websiteUrl, "their-code"))}
      </p>
    </div>
  );
}

/** Writes a new post, or edits `post` when one is given. */
export function PostForm({
  workspaceId,
  programId,
  websiteUrl,
  post,
  onDone,
}: {
  workspaceId: string;
  programId: string;
  /** For the preview's example link. */
  websiteUrl: string;
  post?: PostContent & { id: string };
  onDone?: () => void;
}) {
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // Where the company's cursor last was; null until they click into the text.
  const selection = useRef<Selection | null>(null);
  const save = useSavePost(
    { workspaceId, programId },
    {
      postId: post?.id,
      onSaved: () => {
        toast.success(post ? "Post saved" : "Post added");
        if (!post) form.reset();
        onDone?.();
      },
    },
  );
  const form = useAppForm({
    defaultValues: post ? { title: post.title, body: post.body } : empty,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: postSchema },
    onSubmit: ({ value }) => submitWith(save, postSchema.parse(value)),
  });

  function insertLink() {
    const next = withPlaceholder(form.getFieldValue("body"), selection.current);
    form.setFieldValue("body", next.body);
    selection.current = { start: next.cursor, end: next.cursor };
    focusAt(bodyRef, next.cursor);
  }

  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-4">
        <FormError error={save.error && "Couldn't save the post. Try again."} />
        <form.AppField name="title">
          {(field) => (
            <field.TextField label="Name" placeholder="Launch tweet" />
          )}
        </form.AppField>
        <form.AppField name="body">
          {(field) => (
            <field.TextareaField
              ref={bodyRef}
              onSelect={(event) => {
                const { selectionStart, selectionEnd } = event.currentTarget;
                selection.current = {
                  start: selectionStart,
                  end: selectionEnd,
                };
              }}
              label="Post"
              placeholder="Acme saves me hours every week. Try it:"
              description="Don't paste a link here. Click “Insert affiliate link” and we'll put each affiliate's own link in that spot. Without it, their link is added at the end."
            />
          )}
        </form.AppField>
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={insertLink}
          >
            <LinkIcon />
            Insert affiliate link
          </Button>
        </div>
        <form.Subscribe selector={(state) => state.values.body}>
          {(body) => <Preview body={body} websiteUrl={websiteUrl} />}
        </form.Subscribe>
        <div className="flex gap-2">
          <form.SubmitButton pendingLabel="Saving…">
            {post ? "Save post" : "Add post"}
          </form.SubmitButton>
          {onDone && (
            <Button type="button" variant="ghost" onClick={onDone}>
              Cancel
            </Button>
          )}
        </div>
      </form.Form>
    </form.AppForm>
  );
}
