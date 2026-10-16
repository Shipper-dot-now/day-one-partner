"use client";

import "./globals.css";

/**
 * Replaces the root layout when it fails, so it renders its own document
 * and can't rely on the app's providers or components.
 */
export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body className="flex min-h-svh items-center justify-center p-6 font-sans">
        <title>Something went wrong · Day One Partner</title>
        <main className="max-w-md space-y-4 text-center">
          <h1 className="font-semibold text-xl">Something went wrong</h1>
          <p className="text-muted-foreground text-sm">
            Day One Partner couldn&apos;t load. Try again in a moment.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            className="rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground text-sm"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
