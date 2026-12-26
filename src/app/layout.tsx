import { ConvexAuthNextjsServerProvider } from "@convex-dev/auth/nextjs/server";
import type { Metadata, Viewport } from "next";
import { Cinzel, EB_Garamond, IBM_Plex_Sans } from "next/font/google";

import { ConvexClientProvider } from "./convex-client-provider";
import "./globals.css";

const cinzel = Cinzel({
  variable: "--font-cinzel",
  subsets: ["latin"],
  weight: ["500", "700", "900"],
});

const plex = IBM_Plex_Sans({
  variable: "--font-plex",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const garamond = EB_Garamond({
  variable: "--font-garamond",
  subsets: ["latin"],
  weight: ["400", "500"],
  style: ["normal", "italic"],
});

export const metadata: Metadata = {
  // No `title` here: Next.js puts a metadata title into the head again after hydration, in front of a page's own <title>,
  // and the first one names the tab (measured 2026-12-26: 3 of 5 hard loads kept the app's name). The layout renders the
  // default <title> below instead: once, and a page's own always goes before it.
  description: "Private live-play console for running Daggerheart campaigns.",
};

export const viewport: Viewport = {
  themeColor: "#0c0b11",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ConvexAuthNextjsServerProvider>
      <html
        lang="en"
        className={`${cinzel.variable} ${plex.variable} ${garamond.variable} h-full antialiased`}
      >
        <body className="flex min-h-full flex-col">
          <title>Daggerheart · Campaign Ledger</title>
          <ConvexClientProvider>{children}</ConvexClientProvider>
        </body>
      </html>
    </ConvexAuthNextjsServerProvider>
  );
}
