import Link from "next/link";

export default function NotFound() {
  return <main className="recovery">
    <p>404</p>
    <h1>Page not found</h1>
    <Link className="primary" href="/">Return to CiteCrawl</Link>
  </main>;
}
