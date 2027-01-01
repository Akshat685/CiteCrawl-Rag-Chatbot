"use client";

import { Analytics } from "@vercel/analytics/next";
import { useEffect, useRef, useState } from "react";
import { Icon, Mark } from "./icons";

export function Header() {
  const guide = useRef<HTMLDialogElement>(null);
  const [dark, setDark] = useState(false);
  const [analytics, setAnalytics] = useState(false);

  useEffect(() => {
    setAnalytics(!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname));
    try {
      if (localStorage.getItem("citecrawl-theme") === "dark") {
        document.documentElement.dataset.theme = "dark";
        setDark(true);
      }
    } catch {
      // Storage can be disabled. The toggle still works in memory.
    }
  }, []);

  function changeTheme() {
    const theme = dark ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    setDark(!dark);
    try {
      localStorage.setItem("citecrawl-theme", theme);
    } catch {
      // Keep the selection for the current document.
    }
  }

  return (
    <>
      <header className="masthead">
        <div className="wordmark"><Mark />CiteCrawl</div>
        <button className="quiet help" aria-haspopup="dialog" onClick={() => guide.current?.showModal()}>
          <Icon name="book" />How it works
        </button>
        <span className="divider" />
        <button className="quiet" onClick={changeTheme} aria-label={dark ? "Use light mode" : "Use dark mode"}>
          <Icon name={dark ? "sun" : "moon"} size={21} />
        </button>
      </header>
      <dialog ref={guide} aria-labelledby="guide-heading">
        <div className="row">
          <h2 id="guide-heading">How it works</h2>
          <button className="quiet" aria-label="Close guide" onClick={() => guide.current?.close()}>
            <Icon name="close" size={22} />
          </button>
        </div>
        <ol>
          <li><strong>Enter a public URL</strong>Start with the page you want to explore. CiteCrawl follows links on that site up to two levels deep.</li>
          <li><strong>Wait for the index</strong>Up to 10 pages are split into searchable passages. Requests are spaced out to reduce load on the site.</li>
          <li><strong>Ask and verify</strong>Ask about the indexed text. Check cited excerpts and open the original pages to verify the answer.</li>
        </ol>
        <footer>
          Built with Next.js · Gemini API · RAG pipeline
          <p className="privacy-note"><a href="/privacy" target="_blank" rel="noopener">Privacy</a></p>
        </footer>
      </dialog>
      {analytics && <Analytics />}
    </>
  );
}
