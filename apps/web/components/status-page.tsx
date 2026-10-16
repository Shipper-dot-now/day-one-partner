import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/** A full-page message with next steps: errors, 404s, expired links. */
export function StatusPage({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-8 p-6">
      <Brand />
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>
            <h1 className="font-semibold text-2xl tracking-tight">{title}</h1>
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        {children && <CardFooter className="gap-2">{children}</CardFooter>}
      </Card>
    </div>
  );
}
