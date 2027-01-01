import { NextResponse, type NextRequest } from "next/server";

/**
 * Add a Content-Security-Policy to every page. Only scripts that carry this request's
 * one-time code (nonce) can run, so text that slips into a page cannot run as a script.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";

  const policy = [
    "default-src 'self'",
    // strict-dynamic lets our own scripts load others, such as Vercel Analytics.
    // The development tools need eval and inline styles.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join("; ");

  // Next.js reads the nonce from the request header and adds it to its own scripts.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);

  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  // Pages only: not the API, built files, Vercel's own scripts or files with an extension.
  matcher: "/((?!api/|_next/|_vercel/|.*\\.).*)"
};
