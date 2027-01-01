import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { config, proxy } from "../proxy";

const policy = () => proxy(new NextRequest("http://localhost/", {
  headers: { "Content-Security-Policy": "script-src *" }
})).headers.get("Content-Security-Policy") ?? "";

it("allows only scripts with a code that changes on every request", () => {
  const [first, second] = [policy(), policy()];
  const scripts = first.split("; ").find(rule => rule.startsWith("script-src"));
  expect(scripts).toMatch(/^script-src 'self' 'nonce-[A-Za-z0-9+/=]{40,}' 'strict-dynamic'$/);
  expect(first).not.toContain("unsafe");
  expect(first).not.toBe(second);
});

it("covers pages, but not the API or files", () => {
  const matches = (path: string) => new RegExp(`^${config.matcher}$`).test(path);
  for (const path of ["/", "/privacy", "/missing/page", "/apiary"]) expect(matches(path), path).toBe(true);
  for (const path of ["/api/chat", "/_next/static/a.js", "/_vercel/insights/script.js", "/valley-840.webp"]) {
    expect(matches(path), path).toBe(false);
  }
});
