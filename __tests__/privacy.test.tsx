import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as chat } from "../app/api/chat/route";
import { POST as crawl } from "../app/api/crawl/route";
import PrivacyPage from "../app/privacy/page";
import { getClientIp, shortenIp } from "../lib/rate-limit";

const logs = vi.hoisted(() => [] as unknown[]);
vi.mock("../lib/logger", () => {
  const record = (...entry: unknown[]) => { logs.push(entry); };
  return { createLogger: () => ({ info: record, warn: record, error: record }) };
});
vi.mock("../lib/crawler", () => ({
  DEFAULT_CRAWL_CONFIG: { maxPages: 10, maxDepth: 2 },
  crawlSite: async () => ({ rootUrl: "https://example.org/", pages: [], errors: [], warnings: [] })
}));

afterEach(() => vi.unstubAllEnvs());

it("keeps full addresses, URLs and questions out of the logs", async () => {
  const request = (body: object) => new NextRequest("http://localhost/api", {
    method: "POST", headers: { "x-forwarded-for": "203.0.113.77" }, body: JSON.stringify(body)
  });
  for (let i = 0; i < 6; i++) await crawl(request({ url: "https://example.org/reset?token=secret-token" }));
  for (let i = 0; i < 21; i++) await chat(request({ question: "My private question", siteId: "none" }));

  const text = JSON.stringify(logs);
  expect(text).toContain("Rate limited");
  expect(text).toContain("203.0.113.0/24");
  expect(text).toContain('"site":"example.org"');
  expect(text).not.toMatch(/203\.0\.113\.77|secret-token|private question/);
});

it("shortens IPv6 and unknown addresses", () => {
  const ip = (value: string) => shortenIp(getClientIp(new Request("http://localhost", { headers: { "x-forwarded-for": value } })));
  expect(ip("2001:db8:1:2:3::9")).toBe("2001:db8:1::/48");
  expect(ip("bad")).toBe("unknown");
});

describe("PrivacyPage", () => {
  it("says what Google receives and shows a contact only when one is set", () => {
    expect(renderToStaticMarkup(<PrivacyPage />)).toContain("Google receives");
    expect(renderToStaticMarkup(<PrivacyPage />)).not.toContain("Contact");
    vi.stubEnv("PRIVACY_CONTACT", "privacy@example.org");
    expect(renderToStaticMarkup(<PrivacyPage />)).toContain('href="mailto:privacy@example.org"');
  });
});
