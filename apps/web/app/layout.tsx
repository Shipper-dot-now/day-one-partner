import type { Metadata } from "next";
import { Geist, Geist_Mono, Newsreader } from "next/font/google";
import type { ReactNode } from "react";

import "./globals.css";
import { cn } from "@/lib/utils";
import { Providers } from "./providers";

// The website's type: Geist, with light Newsreader for big statements.
const fontSans = Geist({ subsets: ["latin"], variable: "--font-sans" });
const fontMono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });
const fontSerif = Newsreader({
  subsets: ["latin"],
  weight: ["300", "400"],
  variable: "--font-serif",
});

export const metadata: Metadata = {
  title: { default: "Day One Partner", template: "%s · Day One Partner" },
  description: "Affiliate programs for SaaS, free until you're making money.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "font-sans antialiased",
        fontSans.variable,
        fontMono.variable,
        fontSerif.variable,
      )}
    >
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
