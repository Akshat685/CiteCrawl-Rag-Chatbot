import { useEffect, useState } from "react";

const SLOW_AFTER_SECONDS = 15;

/** Waiting text with a running timer, so a long wait never looks frozen. */
export function Waiting({ text, slowText = text }: { text: string; slowText?: string }) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      {seconds < SLOW_AFTER_SECONDS ? text : slowText}
      {/* Hidden from screen readers, which would otherwise announce every second. */}
      {seconds > 0 && <span className="timer" aria-hidden="true">{seconds}s</span>}
    </>
  );
}
