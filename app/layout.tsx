import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Header } from "./header";
import "@fontsource-variable/newsreader/wght.css";
import "@fontsource-variable/newsreader/wght-italic.css";
import "@fontsource-variable/dm-sans/wght.css";
import "./globals.css";
import "./tokens.css";
import "./shell.css";
import "./motion.css";

export const metadata: Metadata = {
  title: "CiteCrawl — Chat with any Website",
  description: "Crawl a website, index its content with AI, and ask grounded questions with source-cited answers."
};

export const viewport: Viewport = { viewportFit: "cover" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Render for each request, so that scripts carry the one-time code from proxy.ts.
  await connection();

  return (
    <html lang="en">
      <body>
        <Header />
        {children}
      </body>
    </html>
  );
}
