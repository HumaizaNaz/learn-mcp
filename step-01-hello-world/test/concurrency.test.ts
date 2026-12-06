import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("greet request isolation", () => {
  it("returns the correct name for 20 concurrent calls", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `Person-${i}`);
    const responses = await Promise.all(names.map((name, id) => SELF.fetch("http://localhost/mcp", {
      method: "POST",
      headers: {
  host: "localhost",
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
},
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "greet", arguments: { name } } }),
    })));

    for (const [i, response] of responses.entries()) { 
      if (response.status !== 200) console.log("STATUS:", response.status, "BODY:", await response.clone().text());
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).toContain(`Hello, ${names[i]}!`);
      for (const other of names.filter((name) => name !== names[i])) {
        expect(body).not.toContain(`Hello, ${other}!`);
      }
    }
  });
});
