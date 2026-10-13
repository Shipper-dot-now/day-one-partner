import { Button } from "@/components/ui/button";

export default function HomePage() {
  return (
    <main className="flex min-h-svh flex-col items-start gap-4 p-6">
      <h1 className="font-medium text-lg">Day One Partner</h1>
      <p className="text-muted-foreground text-sm">
        Affiliate programs for SaaS, free until you&apos;re making money.
      </p>
      <Button>Get started</Button>
    </main>
  );
}
