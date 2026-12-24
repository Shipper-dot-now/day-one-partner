"use client";

import { QueryReadError } from "@/components/query-read-error";
import { Skeleton } from "@/components/ui/skeleton";
import { type Announcement, useAnnouncements } from "./queries";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });

function Sent({ item }: { item: Announcement }) {
  const to = item.programName
    ? `${item.programName} affiliates`
    : "every program";
  const people =
    item.recipients === 1
      ? "1 person"
      : `${item.recipients.toLocaleString()} people`;
  return (
    <li className="flex flex-col gap-1 border-b border-border py-4 last:border-b-0">
      <details>
        <summary className="cursor-pointer list-none">
          <p className="font-medium">{item.subject}</p>
          <p className="text-sm text-muted-foreground">
            {when(item.createdAt)} · {to} · {people}
            {item.sentBy ? ` · by ${item.sentBy}` : ""}
          </p>
        </summary>
        <p className="mt-3 whitespace-pre-wrap text-sm">{item.body}</p>
      </details>
    </li>
  );
}

/** What the workspace sent its affiliates; open one to read it again. */
export function AnnouncementHistory({ workspaceId }: { workspaceId: string }) {
  const list = useAnnouncements(workspaceId);
  if (list.isPending) return <Skeleton className="h-16 w-full" />;
  if (list.isError)
    return (
      <QueryReadError subject="announcements" retry={() => list.refetch()} />
    );
  if (!list.data.length)
    return (
      <p className="text-sm text-muted-foreground">
        Nothing sent yet. Announcements you send show here.
      </p>
    );
  return (
    <ul className="flex flex-col">
      {list.data.map((item) => (
        <Sent key={item.id} item={item} />
      ))}
    </ul>
  );
}
