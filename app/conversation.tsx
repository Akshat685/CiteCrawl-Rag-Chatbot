import dynamic from "next/dynamic";
import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatApiResponse, CrawlApiResponse } from "@/lib/types";
import { ask, failure } from "./api-client";
import { Icon } from "./icons";
import { Waiting } from "./waiting";

type Exchange = ChatApiResponse & { question: string; error?: string };
const Answer = dynamic(() => import("./answer"), {
  loading: () => <p>Formatting answer…</p>
});

export function Conversation({ index, onReplace }: {
  index: CrawlApiResponse;
  onReplace: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Exchange[]>([]);
  const [pending, setPending] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const issues = [...index.warnings, ...index.errors];

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const thread = log.current;
    const latest = thread?.lastElementChild;
    // Keep the beginning of a long response in view while it streams.
    if (thread && latest instanceof HTMLElement && follow.current) thread.scrollTop = latest.offsetTop;
  }, [turns]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || pending) return;
    setQuestion("");
    setPending(true);
    input.current?.focus();
    follow.current = true;
    let answer = "";
    const show = (turn: ChatApiResponse, error?: string) =>
      setTurns([...turns, { question: text, ...turn, error }]);
    show({ answer, sources: [] });
    try {
      const result = await ask(index.siteId, text, partial => {
        answer = partial;
        show({ answer, sources: [] });
      });
      show(result);
    } catch (cause) {
      show({ answer, sources: [] }, failure(cause));
      setQuestion(current => current || text);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="row">
        <h1>{new URL(index.rootUrl).hostname}</h1>
        <button className="secondary" onClick={onReplace} disabled={pending}>
          <Icon name="plus" /> New crawl
        </button>
      </div>
      <p className="stats" role="status">
        <Icon name="check" /> Indexed · {index.pagesCrawled} {index.pagesCrawled === 1 ? "page" : "pages"} · {index.chunksCreated} chunks
      </p>
      {issues.length > 0 && (
        <details className="issues">
          <summary>Crawl warnings and errors ({issues.length})</summary>
          <ul>{issues.map((item, i) => <li key={i}>{item}</li>)}</ul>
        </details>
      )}
      <div className="thread" role="log" aria-label="Conversation" aria-busy={pending}
        tabIndex={0} ref={log} onScroll={({currentTarget: node}) => {
          follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40;
        }}>
        {!turns.length && (
          <div className="empty">
            <Icon name="chat" size={32} />
            <h2>What would you like to know?</h2>
            <p>Ask about this site’s content, then check the cited passages.</p>
          </div>
        )}
        {turns.map((turn, i) => (
          <ExchangeView key={i} turn={turn} streaming={pending && i === turns.length - 1} />
        ))}
      </div>
      <form onSubmit={submit} className="entry composer">
        <input ref={input} aria-label="Your question" placeholder="Ask a question…" maxLength={2000}
          value={question} onChange={event => setQuestion(event.target.value)} required />
        <button type="submit" disabled={pending || !question.trim()} aria-busy={pending} className="primary">
          Ask <Icon name={pending ? "loading" : "arrow"} />
        </button>
      </form>
      <p className="privacy-note">
        Questions are sent to Google Gemini. Don’t enter personal information. <a href="/privacy" target="_blank" rel="noopener">Privacy</a>
      </p>
      <span className="sr-only" role="status">{pending ? "Finding an answer…" : turns.at(-1)?.error}</span>
    </>
  );
}

const ExchangeView = memo(function ExchangeView({ turn, streaming }: { turn: Exchange; streaming: boolean }) {
  return (
    <article>
      <div className="turn-label">Your question</div>
      <h2>{turn.question}</h2>
      <div className="row answer-heading">
        <span className="turn-label"><Icon name="book" size={17} />Answer</span>
        {turn.answer && !streaming && !turn.error && <CopyAnswer text={turn.answer} />}
      </div>
      <div className={streaming ? "answer streaming" : "answer"}>
        {turn.answer
          ? <Answer text={turn.answer} sources={turn.sources} />
          : streaming && <Waiting text="Reading passages…" slowText="Still working on your answer…" />}
      </div>
      {turn.error && <p className="notice" role="alert">{turn.error}</p>}
      {turn.sources.length > 0 && (
        <section className="sources">
          <h3 className="turn-label">Sources</h3>
          {turn.sources.map(({url, title, excerpt, number}, i) => (
            <div className="source-row" key={url + i}>
              <span className="source-number">Source {number ?? i + 1}</span>
              <a href={url} target="_blank" rel="noopener noreferrer">{title || url}<Icon name="external" size={16} /></a>
              {excerpt && (
                <details>
                  <summary>Excerpt</summary>
                  <blockquote>{excerpt}</blockquote>
                </details>
              )}
            </div>
          ))}
        </section>
      )}
    </article>
  );
});

function CopyAnswer({ text }: { text: string }) {
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 3000);
    return () => clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback("Copied");
    } catch {
      setFeedback("Copy unavailable. Select the text to copy it.");
    }
  }

  return (
    <div className="answer-tools">
      <button className="quiet" onClick={copy}>
        <Icon name={feedback === "Copied" ? "check" : "copy"} size={16} />
        <span aria-live="polite">{feedback || "Copy answer"}</span>
      </button>
    </div>
  );
}
