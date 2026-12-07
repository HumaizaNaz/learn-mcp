# Step 03: Resources and prompts

Live MCP URL: https://learn-mcp-step-03.humaiza-mcp.workers.dev/mcp

The server keeps Step 02's tools and exposes saved notes as `note://{id}` resources. Tools let the model perform actions; resources give clients read-only context; the `summarize_notes` prompt supplies a reusable user-selected request. Its optional `tag` is a keyword focus because the current note schema does not store tags.

The handler publishes resource-list change notifications after create and delete. These reach opted-in listeners on the same handler instance; they are not a cross-region broadcast. KV is eventually consistent, so a fresh list may lag. Prompts are client-selected templates; skills are reusable instructions that a model can load when relevant, subject to client support.

Step 03 uses its own KV namespace, bound as `NOTES`; local development uses separate local data. The TypeScript check and four local tests passed. The deployed server successfully created a fictional note, listed and read its resource, listed and rendered the summary prompt, and deleted the test note. Claude created and read a note through tools, but did not expose resources in the tested chat. ChatGPT listed notes through tools but did not expose resources or the prompt in the tested chat. MCP Inspector successfully read the resource and rendered the prompt. This practice server has no authentication; use fictional data only.
