/**
 * Limits per client and a daily cap for everyone together.
 *
 * With Redis, all server instances share the counts. Without it, or while it is unavailable,
 * each instance counts in its own memory, so the limits still apply but less strictly.
 */
import ipaddr from "ipaddr.js";
import { createLogger } from "./logger";
import { hasRedis, redis } from "./redis";

const log = createLogger("rate-limit");

type RateLimiterConfig = {
  /** Maximum number of requests allowed within the window. */
  maxRequests: number;
  /** Time window in milliseconds. */
  windowMs: number;
};

export type LimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

const UNKNOWN_CLIENT = "unknown";

function secondsToMidnight(now: Date): number {
  return Math.ceil((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime()) / 1000);
}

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

/** Use the shared count, or the local one when Redis is missing or fails. */
async function sharedOr<T>(shared: () => Promise<T>, local: () => T): Promise<T> {
  if (!hasRedis()) return local();
  try {
    return await shared();
  } catch (error) {
    log.error({ error: error instanceof Error ? error.message : String(error) }, "Shared limit unavailable; using local count");
    return local();
  }
}

/** A per-client limit in fixed windows, shared through Redis. */
function createSharedRateLimiter(name: string, config: RateLimiterConfig) {
  const local = createRateLimiter(config);
  return {
    check: (client: string): Promise<LimitResult> => sharedOr(async () => {
      const now = Date.now();
      const window = Math.floor(now / config.windowMs);
      const key = `rate:${name}:${window}:${client}`;
      const [count] = await redis([["INCR", key], ["PEXPIRE", key, config.windowMs]]);
      if (Number(count) <= config.maxRequests) return { allowed: true };
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(((window + 1) * config.windowMs - now) / 1000)) };
    }, () => local.check(client))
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

    return { allowed: false, retryAfterSeconds: secondsToMidnight(now) };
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

/** The daily limit, shared through Redis. */
function createSharedDailyLimiter(name: string, getMax: () => number) {
  const local = createDailyLimiter(getMax);
  const key = () => `daily:${name}:${new Date().toISOString().slice(0, 10)}`;
  const result = (allowed: boolean): LimitResult =>
    allowed ? { allowed } : { allowed, retryAfterSeconds: secondsToMidnight(new Date()) };

  return {
    check: (): Promise<LimitResult> => sharedOr(async () => {
      const [used] = await redis([["GET", key()]]);
      return result(Number(used ?? 0) < getMax());
    }, () => local.check()),

    consume: (): Promise<LimitResult> => sharedOr(async () => {
      // INCR counts and reads in one step, so two instances cannot both take the last use.
      const [used] = await redis([["INCR", key()], ["EXPIRE", key(), 2 * 24 * 3600]]);
      if (Number(used) <= getMax()) return result(true);
      await redis([["DECR", key()]]);
      return result(false);
    }, () => local.consume())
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
export const crawlLimiter = createSharedRateLimiter("crawl", { maxRequests: 5, windowMs: 60_000 });
export const chatLimiter = createSharedRateLimiter("chat", { maxRequests: 20, windowMs: 60_000 });

/** These bound the daily Gemini cost even if someone uses many addresses. Set one to 0 to pause that feature. */
export const dailyCrawlLimiter = createSharedDailyLimiter("crawl", () => envNumber("DAILY_CRAWL_LIMIT", 200));
export const dailyChatLimiter = createSharedDailyLimiter("chat", () => envNumber("DAILY_CHAT_LIMIT", 1_000));

/** Shorten an address for logs: the last part of IPv4, or everything after an IPv6 /48, is removed. */
export function shortenIp(client: string): string {
  if (client === UNKNOWN_CLIENT) return client;
  return client.includes(":")
    ? `${client.split(":").slice(0, 3).join(":")}::/48`
    : client.replace(/\d+$/, "0/24");
}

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
