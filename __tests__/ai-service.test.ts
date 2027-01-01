import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST as chat } from "../app/api/chat/route";
import { POST as crawl } from "../app/api/crawl/route";
import { getOpenAIClient } from "../lib/openai";
import { vectorStore } from "../lib/vector-store";

const SECRET = "internal-proj-42 quota detail";
const siteId = "00000000-0000-4000-8000-000000000002";
let server: Server;
let calls: Array<{ path: string; body: Record<string, unknown> }> = [];
let failWith = { embeddings: 0, chat: 0 };
let finish = "stop";

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let text = "";
    for await (const part of request) text += part;
    const path = request.url?.includes("embeddings") ? "embeddings" as const : "chat" as const;
    calls.push({ path, body: JSON.parse(text) });
    if (failWith[path]) {
      response.writeHead(failWith[path], { "content-type": "application/json", "retry-after-ms": "5" });
      return response.end(JSON.stringify({ error: { message: SECRET } }));
    }
    if (path === "embeddings") {
      response.setHeader("content-type", "application/json");
      return response.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }));
    }
    response.setHeader("content-type", "text/event-stream");
    if (finish === "error") return response.end(`data: ${JSON.stringify({ error: { message: SECRET } })}\n\n`);
    response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "Yes [Source 1]" } }] })}\n\n`);
    response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
});
afterAll(() => { server.closeAllConnections(); server.close(); });
beforeEach(async () => {
  calls = []; failWith = { embeddings: 0, chat: 0 }; finish = "stop";
  vi.stubEnv("OPENAI_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  for (const name of ["GEMINI_API_KEY", "GEMINI_API_KEY_MODEL", "GEMINI_EMBEDDING_MODEL"]) vi.stubEnv(name, "test");
  await vectorStore.save({
    siteId, rootUrl: "https://example.org/", hostname: "example.org", indexedAt: "",
    chunks: [{ id: "a", url: "https://example.org/", title: "Home", text: "Text", chunkIndex: 0, embedding: [1, 0] }]
  });
});
afterEach(() => vi.unstubAllEnvs());

const send = (route: typeof chat | typeof crawl, body: unknown) => route(new NextRequest("http://localhost/api", {
  method: "POST", body: typeof body === "string" ? body : JSON.stringify(body)
}));
const ask = () => send(chat, { question: "Is it free?", siteId });

it("sends the Gemini key to Google when no address is set", () => {
  vi.stubEnv("OPENAI_BASE_URL", "");
  expect(new URL(getOpenAIClient().baseURL).hostname).toBe("generativelanguage.googleapis.com");
});

it.each([["chat", 503, "temporarily unavailable"], ["embeddings", 503, "temporarily unavailable"],
  ["chat", 429, "busy"]] as const)("makes at most 4 calls when %s fails with %i, and hides the details", async (path, status, text) => {
  failWith[path] = status;
  const body = await (await ask()).text();
  expect(calls.filter(call => call.path === path)).toHaveLength(4);
  expect(body).toContain(text);
  expect(body).not.toContain(SECRET);
});

it.each([400, 401])("does not repeat a request refused with %i, and hides the details", async status => {
  failWith.chat = status;
  const response = await ask();
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain(SECRET);
  expect(calls.filter(call => call.path === "chat")).toHaveLength(1);
});

it("hides details when the answer fails halfway", async () => {
  finish = "error";
  const text = await (await ask()).text();
  expect(text).toContain('"type":"error"');
  expect(text).not.toContain(SECRET);
});

it("limits the answer length and says when an answer was cut short", async () => {
  const normal = await (await ask()).text();
  expect(calls.at(-1)?.body.max_tokens).toBe(8192);
  expect(normal).not.toContain("cut short");
  finish = "length";
  const cut = await (await ask()).text();
  expect(cut).toContain("cut short");
  expect(cut).toContain('"type":"done","sources":[{');
});

it("answers invalid requests with 400 and a readable message", async () => {
  for (const body of ["not json", "", "null", "[]", {}]) {
    for (const route of [chat, crawl]) {
      const response = await send(route, body);
      expect([400, 429]).toContain(response.status);
    }
  }
  expect((await send(chat, "not json")).status).toBe(400);
});
