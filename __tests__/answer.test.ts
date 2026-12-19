import { describe, expect, it } from "vitest";
import { readAnswer, webUrl } from "@/app/api-client";

describe("client answer protocol", () => {
  it("handles the no-match JSON response", async () => {
    const result = {answer:"No matching text.", sources:[]};
    expect(await readAnswer(Response.json(result), () => {})).toEqual(result);
  });

  it("decodes fragmented UTF-8 and filters unsafe or missing source fields", async () => {
    const source = {url:"https://example.org/",title:"Guide"};
    const data = [
      {type:"token",content:"Café"},
      {type:"token",content:" guide"},
      {type:"done",sources:[source, null, {url:"javascript:void(0)"}]}
    ].map(event => "data: " + JSON.stringify(event)).join("\r\n\r\n");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of new TextEncoder().encode(data)) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      }
    });
    const updates: string[] = [];
    const result = await readAnswer(new Response(body), text => updates.push(text));
    expect(updates).toEqual(["Café","Café guide"]);
    expect(result).toEqual({answer:"Café guide", sources:[{...source, number:1}]});
  });

  it.each(["data: {", 'data: {"type":"error"}', 'data: {"type":"token","content":"partial"}'])(
    "rejects incomplete or failed streams %s", async data => {
      await expect(readAnswer(new Response(data), () => {})).rejects.toThrow();
    }
  );

  it.each(["ftp://example.org","data:text/plain,hello","https://name@example.org","/relative"])(
    "rejects non-web or credentialed links %s", url => expect(webUrl(url)).toBeNull()
  );
});
