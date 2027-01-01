import type { Metadata } from "next";
import { hasRedis } from "@/lib/redis";
import { INDEX_LIFETIME_HOURS } from "@/lib/vector-store";

export const metadata: Metadata = {
  title: "Privacy — CiteCrawl",
  description: "What CiteCrawl does with the websites and questions you enter."
};

// Read PRIVACY_CONTACT when the page is opened, so a built Docker image can be configured later.
export const dynamic = "force-dynamic";

export default function PrivacyPage() {
  const saved = hasRedis();
  const contact = process.env.PRIVACY_CONTACT?.trim();

  return (
    <main className="workspace document">
      <h1>Privacy</h1>
      <p>CiteCrawl has no accounts. Please do not enter personal, confidential or sensitive information.</p>

      <h2>Sent to Google</h2>
      <p>
        CiteCrawl uses the Google Gemini API. Google receives the text of the pages that are crawled, your questions,
        and the passages used to answer them.
      </p>
      <p>
        If this site runs on Gemini’s free plan, Google may use that text to improve its products, and people at Google
        may read it. Google describes this in the{" "}
        <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noopener noreferrer">Gemini API terms</a>.
      </p>

      <h2>Kept on the server</h2>
      <ul>
        <li>
          The text of crawled pages is deleted after {INDEX_LIFETIME_HOURS} hours.
          {saved ? " Until then it is stored in a database run by Upstash." : " It is also lost when the server restarts."}
        </li>
        <li>Your questions and answers are not saved by CiteCrawl.</li>
        <li>
          Logs record the name of the crawled website, the length of each question, errors, and a shortened IP address.
          Your full IP address is not logged. It is kept briefly, {saved ? "in the same database" : "in the server’s memory"},
          to limit how often the site is used.
        </li>
        <li>The company hosting this site may keep its own logs, including IP addresses.</li>
      </ul>

      <h2>Kept in your browser</h2>
      <p>
        Your light or dark theme is saved on your device. The conversation disappears when you reload or close the page.
        CiteCrawl sets no cookies.
      </p>

      <h2>Visitor statistics</h2>
      <p>
        Vercel Web Analytics counts page visits without third-party cookies.{" "}
        <a href="https://vercel.com/docs/analytics/privacy-policy" target="_blank" rel="noopener noreferrer">
          How Vercel handles this data
        </a>
      </p>

      <h2>The websites you crawl</h2>
      <p>They receive requests from CiteCrawl’s server, not from your device. Opening a source link visits that site directly.</p>

      {contact && (
        <>
          <h2>Contact</h2>
          <p>For privacy questions or requests, write to <a href={`mailto:${contact}`}>{contact}</a>.</p>
        </>
      )}

      <p><a className="primary" href="/">Go to CiteCrawl</a></p>
    </main>
  );
}
