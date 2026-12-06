# Step 02: Notes tools

Live MCP URL: https://stockroom-step-02.humaiza-mcp.workers.dev/mcp

This practice Worker stores notes in a KV namespace and exposes create, list, read and delete tools. KV is eventually consistent, so recent changes can take time to appear across locations. This server has no authentication: use fictional data only.

The production namespace is bound as `NOTES` in `wrangler.jsonc`; local development uses separate local KV data. Run `npm install`, `npm run typecheck`, `npm test`, and `npm run dev` from this directory. Both local tests passed. After deployment, a fictional note was created, listed, read and deleted successfully through the live MCP endpoint. The four tools were also tested in Claude and ChatGPT; screenshots are in this folder.
