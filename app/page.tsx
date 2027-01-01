"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CrawlApiResponse, CrawlProgress } from "@/lib/types";
import { failure, indexSite, webUrl } from "./api-client";
import { Conversation } from "./conversation";
import { Icon } from "./icons";
import { Waiting } from "./waiting";

export default function HomePage() {
  const [index, setIndex] = useState<CrawlApiResponse | null>(null);
  const replace = useRef<HTMLDialogElement>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("offline", sync);
    window.addEventListener("online", sync);
    return () => {
      window.removeEventListener("offline", sync);
      window.removeEventListener("online", sync);
    };
  }, []);

  return (
    <main className={index ? "workspace" : "landing"}>
      {offline && <p role="status" className="notice">You’re offline. Reconnect to crawl or ask questions.</p>}
      {index ? (
        <>
          <Conversation key={index.siteId} index={index} onReplace={() => replace.current?.showModal()} />
          <dialog className="replace" ref={replace} aria-labelledby="replace-heading">
            <div className="row">
              <h2 id="replace-heading">New crawl</h2>
              <button className="quiet" aria-label="Cancel new crawl" onClick={() => replace.current?.close()}>
                <Icon name="close" />
              </button>
            </div>
            <p>A successful crawl replaces this conversation. Close this window to keep it.</p>
            <CrawlForm key={index.siteId} initial={index.rootUrl} onIndexed={result => {
              replace.current?.close();
              setIndex(result);
            }} />
          </dialog>
        </>
      ) : (
        <>
          <section className="intro">
            <h1>Chat with any <em>website.</em></h1>
            <p>Paste a URL, ask a question, and get answers with citations<br className="wide" /> straight from the source.</p>
            <CrawlForm onIndexed={setIndex} />
            <p className="privacy-note"><a href="/privacy">Privacy</a></p>
          </section>
          <div className="landscape" aria-hidden="true">
            <img alt="" width="2172" height="724" src="/valley-1500.webp"
              srcSet="/valley-840.webp 840w, /valley-1500.webp 1500w, /valley-2172.webp 2172w"
              sizes="(max-width: 640px) 100vw, (max-width: 840px) 840px, 100vw" />
          </div>
        </>
      )}
    </main>
  );
}

function progressText(progress: CrawlProgress | null) {
  if (!progress) return "Opening the website…";
  return progress.stage === "reading"
    ? `Reading page ${progress.page} of up to ${progress.maxPages}…`
    : `Indexing ${progress.passages} ${progress.passages === 1 ? "passage" : "passages"}…`;
}

function CrawlForm({ initial = "", onIndexed }: {
  initial?: string;
  onIndexed: (result: CrawlApiResponse) => void;
}) {
  const [ready, setReady] = useState(false);
  const [url, setUrl] = useState(initial);
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState<CrawlProgress | null>(null);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    setReady(true);
    const dialog = input.current?.closest("dialog");
    const cancel = () => request.current?.abort();
    dialog?.addEventListener("close", cancel);
    return () => {
      dialog?.removeEventListener("close", cancel);
      cancel();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!webUrl(url)) {
      setError("Enter a public http:// or https:// URL without login details.");
      input.current?.focus();
      return;
    }
    setPending(true);
    setProgress(null);
    setError("");
    const { signal } = request.current = new AbortController();
    try {
      const result = await indexSite(url.trim(), signal, setProgress);
      if (!signal.aborted) onIndexed(result);
    } catch (cause) {
      if (!signal.aborted) setError(failure(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="crawl" onSubmit={submit}>
      <div className="entry">
        <label>
          <Icon name="globe" size={23} />
          <input type="url" ref={input} value={url} onChange={event => {
            setUrl(event.target.value);
            setError("");
          }} readOnly={pending} aria-invalid={error && !webUrl(url) ? true : undefined} required autoCapitalize="none" spellCheck={false}
            aria-label="Website URL to crawl" aria-describedby={error ? "crawl-error" : "limits"}
            placeholder="https://example.com" />
        </label>
        <button className="primary" type="submit" disabled={!ready || pending} aria-busy={pending}>
          {pending ? "Crawling…" : initial ? "Replace site" : "Crawl site"}
          <Icon name={pending ? "loading" : "arrow"} size={20} />
        </button>
      </div>
      {error && <p className="notice" role="alert" id="crawl-error">{error}</p>}
      <div className="limits" id="limits">
        <span><Icon name="pages" size={16} />Up to 10 pages</span>
        <span><Icon name="layers" size={16} />Depth 2</span>
        <span><Icon name="clock" size={16} />Polite crawling</span>
      </div>
      {pending && (
        <div className="notice progress">
          <p role="status"><Waiting text={progressText(progress)} /></p>
          <button className="quiet" type="button" aria-label="Cancel crawl" onClick={() => {
            request.current?.abort();
            input.current?.focus();
          }}>Cancel</button>
        </div>
      )}
    </form>
  );
}
