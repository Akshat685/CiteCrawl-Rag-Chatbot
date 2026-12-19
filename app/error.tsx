"use client";

export default function PageError({ reset }: { reset: () => void }) {
  return <main className="recovery">
    <h1>We couldn’t display this page.</h1>
    <button className="primary" onClick={reset}>Try again</button>
  </main>;
}
