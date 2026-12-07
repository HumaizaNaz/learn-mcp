import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function request(method: string, params: Record<string, unknown> = {}) {
  const response = await SELF.fetch("http://localhost/mcp", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  expect(response.status).toBe(200);
  const text = await response.text();
  const line = text.split("\n").find((value) => value.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}

describe("resources and prompts", () => {
  it("lists and reads a note resource and removes it after deletion", async () => {
    const created = await request("tools/call", { name: "create_note", arguments: { title: "Demo", body: "Send catalog" } });
    const id = created.result.structuredContent.note.id;
    const uri = `note://${id}`;
    const listed = await request("resources/list");
    expect(listed.result.resources.some((item: { uri: string }) => item.uri === uri)).toBe(true);
    const read = await request("resources/read", { uri });
    expect(JSON.parse(read.result.contents[0].text).body).toBe("Send catalog");
    await request("tools/call", { name: "delete_note", arguments: { id } });
    expect((await request("resources/read", { uri })).error).toBeDefined();
  });
  it("lists and renders the summary prompt", async () => {
    const listed = await request("prompts/list");
    expect(listed.result.prompts.some((prompt: { name: string }) => prompt.name === "summarize_notes")).toBe(true);
    const rendered = await request("prompts/get", { name: "summarize_notes", arguments: { tag: "Friday" } });
    expect(rendered.result.messages[0].content.text).toContain("Friday");
  });
});
