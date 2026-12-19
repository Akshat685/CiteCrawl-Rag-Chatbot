import type { Metadata, Viewport } from "next";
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

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Header />
        {children}
      </body>
    </html>
  );
}
