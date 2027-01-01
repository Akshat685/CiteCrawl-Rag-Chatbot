/**
 * In-memory limits: a sliding window per client, and a daily cap for everyone together.
 *
 * Counts belong to one server process and reset when it restarts. With several instances,
 * move them to a shared store such as Redis.
 */
import ipaddr from "ipaddr.js";

type RateLimiterConfig = {
  /** Maximum number of requests allowed within the window. */
  maxRequests: number;
  /** Time window in milliseconds. */
  windowMs: number;
};

export type LimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

const UNKNOWN_CLIENT = "unknown";

export function createRateLimiter({ maxRequests, windowMs }: RateLimiterConfig) {
  // Each limiter has its own counts, so chatting does not use up the crawl limit.
  const clients = new Map<string, number[]>();
  let lastCleanup = Date.now();

  return {
    /** Count a request from this client and say whether it may continue. */
    check(client: string): LimitResult {
      const now = Date.now();
      const windowStart = now - windowMs;

      // Forget idle clients so the map cannot grow forever.
      if (now - lastCleanup >= windowMs) {
        for (const [key, times] of clients) {
          if (times[times.length - 1] <= windowStart) clients.delete(key);
        }
        lastCleanup = now;
      }

      const recent = (clients.get(client) ?? []).filter((time) => time > windowStart);
      if (recent.length >= maxRequests) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)) };
      }

      recent.push(now);
      clients.set(client, recent);
      return { allowed: true };
    }
  };
}

/** A limit shared by all clients. It resets at midnight UTC. */
export function createDailyLimiter(getMax: () => number) {
  let day = "";
  let used = 0;

  function check(): LimitResult {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (today !== day) {
      day = today;
      used = 0;
    }
    if (used < getMax()) return { allowed: true };

    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return { allowed: false, retryAfterSeconds: Math.ceil((midnight - now.getTime()) / 1000) };
  }

  return {
    /** Check without counting. */
    check,
    /** Count one use. Call this right before the first paid request. */
    consume(): LimitResult {
      const result = check();
      if (result.allowed) used += 1;
      return result;
    }
  };
}

/** Read a whole number from the environment, or use the default when it is missing or invalid. */
function envNumber(name: string, fallback: number, min = 0): number {
  const value = process.env[name]?.trim();
  return value && /^\d+$/.test(value) && Number(value) >= min ? Number(value) : fallback;
}

/**
 * Crawl is expensive (makes 10+ HTTP requests + multiple Gemini API calls).
 * Chat is cheaper but still involves an embedding + LLM call.
 */
export const crawlLimiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000 });
export const chatLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });

/** These bound the daily Gemini cost even if someone uses many addresses. Set one to 0 to pause that feature. */
export const dailyCrawlLimiter = createDailyLimiter(() => envNumber("DAILY_CRAWL_LIMIT", 200));
export const dailyChatLimiter = createDailyLimiter(() => envNumber("DAILY_CHAT_LIMIT", 1_000));

/**
 * Identify the client by IP address.
 *
 * Anyone can send their own X-Forwarded-For, and each proxy adds the address it saw at the
 * end. So the trustworthy entry is counted from the right, one per proxy in front of the app.
 * Without a proxy the header can still be faked; only the daily limits apply then.
 */
export function getClientIp(request: Request): string {
  const chain = request.headers.get("x-forwarded-for")?.split(",").map((entry) => entry.trim()) ?? [];
  const address = chain.at(-envNumber("TRUSTED_PROXY_COUNT", 1, 1));
  if (!address || !ipaddr.isValid(address)) return UNKNOWN_CLIENT;

  const ip = ipaddr.process(address);
  // One IPv6 customer usually controls a whole /64 network, so count it as one client.
  return ip instanceof ipaddr.IPv6
    ? `${ip.parts.slice(0, 4).map((part) => part.toString(16)).join(":")}::/64`
    : ip.toString();
}
