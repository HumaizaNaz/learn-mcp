import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function call(name: string, args: Record<string, unknown>) {
  const response = await SELF.fetch("http://localhost/mcp", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  expect(response.status).toBe(200);
  const text = await response.text();
  const dataLine = text.split("\n").find((line) => line.startsWith("data:"));
  const json = dataLine ? dataLine.slice(5).trim() : text;
  return JSON.parse(json).result;
}

describe("notes tools", () => {
  it("creates, lists, reads and deletes a note", async () => {
    const created = await call("create_note", { title: "Karachi Foods", body: "Send price list Friday" });
    const id = created.structuredContent.note.id;
    expect(created.structuredContent.note.title).toBe("Karachi Foods");
    expect((await call("list_notes", {})).structuredContent.notes.map((note: { id: string }) => note.id)).toContain(id);
    expect((await call("get_note", { id })).structuredContent.note.body).toBe("Send price list Friday");
    expect((await call("delete_note", { id })).structuredContent.deleted).toBe(true);
    expect((await call("get_note", { id })).isError).toBe(true);
  });
  it("rejects invalid input", async () => {
    const result = await call("create_note", { title: "", body: "test" });
    expect(result.isError).toBe(true);
  });
});
