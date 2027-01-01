import type { ChatApiResponse, CrawlApiResponse, Source } from "@/lib/types";

export function webUrl(value: string) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

async function post(path: string, payload: Record<string, string>, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: "POST", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (response.ok) return response;
  // Provider errors may include configuration details. Only surface validation messages.
  if ([400, 404, 422, 429].includes(response.status) && response.headers.get("content-type")?.includes("application/json")) {
    const { error } = await response.json();
    if (typeof error === "string") throw new Error(error);
  }
  if ([401, 403].includes(response.status)) throw new Error("Access denied. Check that the website is public.");
  throw new Error("The service couldn’t complete your request. Try again in a moment.");
}

export async function indexSite(url: string, signal: AbortSignal): Promise<CrawlApiResponse> {
  const response = await post("/api/crawl", { url }, signal);
  const data = await response.json();
  if (!webUrl(data?.rootUrl) || typeof data.siteId !== "string" || !data.siteId ||
      !Number.isInteger(data.pagesCrawled) || !Number.isInteger(data.chunksCreated)) {
    throw new Error("Incomplete site index. Please crawl again.");
  }
  return { ...data, warnings: strings(data.warnings), errors: strings(data.errors) };
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(item => typeof item === "string") : [];
}

function sources(value: unknown): Source[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) => {
    if (typeof item?.url !== "string" || !webUrl(item.url)) return [];
    return [{
      number: Number.isInteger(item.number) && item.number > 0 ? item.number : index + 1,
      url: item.url,
      title: typeof item.title === "string" ? item.title : "",
      excerpt: typeof item.excerpt === "string" ? item.excerpt : undefined
    }];
  });
}

const interrupted = "The answer was interrupted. Please ask again.";

export async function readAnswer(response: Response, update: (text: string) => void): Promise<ChatApiResponse> {
  if (response.headers.get("content-type")?.includes("application/json")) {
    const result = await response.json();
    if (typeof result?.answer !== "string" || !result.answer.trim()) throw new Error(interrupted);
    return { answer: result.answer, sources: sources(result.sources) };
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error(interrupted);
  const decoder = new TextDecoder();
  let answer = "";
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const event = JSON.parse(line.slice(5));
        if (event.type === "token" && typeof event.content === "string") {
          answer += event.content;
          update(answer);
        } else if (event.type === "done" && answer.trim()) {
          return { answer, sources: sources(event.sources) };
        } else {
          throw new Error(interrupted);
        }
      }
      if (done) throw new Error(interrupted);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function ask(siteId: string, question: string, update: (text: string) => void) {
  return readAnswer(await post("/api/chat", { siteId, question }), update);
}

export function failure(error: unknown) {
  if (!navigator.onLine) return "You’re offline. Reconnect and try again.";
  if (error instanceof SyntaxError) return "Incomplete response. Please try again.";
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message : "Connection failed. Check your network and try again.";
}
