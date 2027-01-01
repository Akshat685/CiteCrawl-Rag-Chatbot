import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** A small stand-in for the Upstash REST API with the commands this app uses. */
export async function startFakeRedis(port = 0) {
  const data = new Map<string, { value: string; expiresAt: number }>();
  const state = { down: false, requests: 0, largestRequest: 0, data };

  const read = (key: string) => {
    const entry = data.get(key);
    return entry && entry.expiresAt > Date.now() ? entry : undefined;
  };
  const add = (key: string, amount: number) => {
    const entry = read(key) ?? { value: "0", expiresAt: Infinity };
    data.set(key, { ...entry, value: String(Number(entry.value) + amount) });
    return Number(data.get(key)?.value);
  };
  const expire = (key: string, ms: number) => {
    const entry = read(key);
    if (entry) entry.expiresAt = Date.now() + ms;
    return entry ? 1 : 0;
  };
  const run = ([name, key, ...args]: string[]) => {
    if (name === "GET") return { result: read(key)?.value ?? null };
    if (name === "SET" && args[1] === "EX") {
      data.set(key, { value: String(args[0]), expiresAt: Date.now() + Number(args[2]) * 1000 });
      return { result: "OK" };
    }
    if (name === "INCR") return { result: add(key, 1) };
    if (name === "DECR") return { result: add(key, -1) };
    if (name === "EXPIRE") return { result: expire(key, Number(args[0]) * 1000) };
    if (name === "PEXPIRE") return { result: expire(key, Number(args[0])) };
    return { error: `ERR unknown command ${name}` };
  };

  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    state.requests += 1;
    state.largestRequest = Math.max(state.largestRequest, body.length);
    response.setHeader("content-type", "application/json");
    if (state.down) return response.writeHead(500).end("{}");
    if (request.url !== "/pipeline" || request.headers.authorization !== "Bearer test-token") {
      return response.writeHead(401).end('{"error":"WRONGPASS"}');
    }
    response.end(JSON.stringify(JSON.parse(body).map(run)));
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));

  return {
    state,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => { server.closeAllConnections(); server.close(); }
  };
}
