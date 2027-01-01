/**
 * Minimal client for the Upstash Redis REST API.
 *
 * Without the environment variables the app keeps everything in memory, which suits local
 * work and a single server. Several instances, as on Vercel, need Redis to share data.
 */
type Command = [name: string, ...args: Array<string | number>];

const KEY_PREFIX = "citecrawl:";

function connection(): { url: string; token: string } | undefined {
  // The Vercel integration sets the KV_ names. Upstash itself uses the others.
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : undefined;
}

export function hasRedis(): boolean {
  return connection() !== undefined;
}

/** Run commands in order. The second item of each command is its key. Throws when any command fails. */
export async function redis(commands: Command[], timeoutMs = 3_000): Promise<unknown[]> {
  const target = connection();
  if (!target) throw new Error("Redis is not configured.");

  const response = await fetch(`${target.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${target.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands.map(([name, key, ...args]) => [name, KEY_PREFIX + key, ...args])),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`Redis request failed with HTTP ${response.status}.`);

  const results = (await response.json()) as Array<{ result?: unknown; error?: string }>;
  const failed = results.find((item) => item.error);
  if (failed) throw new Error(`Redis command failed: ${failed.error}`);
  return results.map((item) => item.result);
}
