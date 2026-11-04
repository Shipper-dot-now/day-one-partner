"use client";

import { CodeBlock } from "@/components/code-block";
import {
  ProgramPicker,
  useSelectedProgram,
} from "@/components/program/program-picker";
import { QueryReadError } from "@/components/query-read-error";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { useEmbedSettings } from "./queries";
import { SecretCard } from "./secret-card";

const signToken = `// npm install jose
import { SignJWT } from "jose";

const secret = new TextEncoder().encode(process.env.DOP_EMBED_SECRET);

// When a signed-in customer opens your "Refer a friend" page:
const token = await new SignJWT({
  sub: customer.id,      // their id in your app, never changes
  email: customer.email,
  name: customer.name,   // optional
})
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("10m") // an hour at most
  .sign(secret);`;

const frame = (embedUrl: string) =>
  `<iframe
  src="${embedUrl}?token=TOKEN_FROM_YOUR_SERVER"
  title="Refer a friend"
  style="width: 100%; height: 720px; border: 0"
></iframe>`;

function Step({
  number,
  title,
  description,
  children,
}: {
  number: number;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-3">
          <span className="flex size-6 items-center justify-center rounded-full bg-primary font-medium text-primary-foreground text-xs">
            {number}
          </span>
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Setup({
  workspaceId,
  programId,
}: {
  workspaceId: string;
  programId: string;
}) {
  const { data, isPending, isError, refetch } = useEmbedSettings({
    workspaceId,
    programId,
  });
  if (isError && !data) {
    return (
      <QueryReadError
        subject="the embed settings"
        retry={() => void refetch()}
      />
    );
  }
  if (isPending || !data) return <Skeleton className="h-96 w-full" />;
  return (
    <div className="flex flex-col gap-6">
      <SecretCard
        workspaceId={workspaceId}
        programId={programId}
        createdAt={data.secretCreatedAt}
      />
      <Step
        number={1}
        title="Sign a token on your server"
        description="It tells us which of your customers is looking, without them signing up anywhere."
      >
        <CodeBlock code={signToken} />
      </Step>
      <Step
        number={2}
        title="Show the page in your app"
        description="Pass the token to your page and frame ours. Customers see their link, QR code and ready-made posts right away."
      >
        <CodeBlock code={frame(data.embedUrl)} />
      </Step>
    </div>
  );
}

/** How a company puts refer-a-friend inside its own app. */
export function EmbedSetup({ workspaceId }: { workspaceId: string }) {
  const {
    data: programs,
    program,
    select,
    isPending,
    isError,
    refetch,
  } = useSelectedProgram(workspaceId);
  const canManage = useCanManage(workspaceId);
  if (isError && !programs) {
    return (
      <QueryReadError subject="your program" retry={() => void refetch()} />
    );
  }
  if (isPending || !programs) return <Skeleton className="h-96 w-full" />;
  if (!canManage) {
    return (
      <p className="text-muted-foreground">
        An owner or admin sets up refer-a-friend, since it involves a secret for
        your servers.
      </p>
    );
  }
  if (!program) {
    return (
      <p className="text-muted-foreground">
        Create your affiliate program first, then come back to embed it.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <ProgramPicker programs={programs} program={program} select={select} />
      <Setup
        key={program.id}
        workspaceId={workspaceId}
        programId={program.id}
      />
    </div>
  );
}
