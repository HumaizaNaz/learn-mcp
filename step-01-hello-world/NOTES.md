# Step 01: Hello World

Live MCP URL: https://learn-mcp-step-01.humaiza-mcp.workers.dev/mcp

The Worker exposes `greet` and `get_time` through `/mcp`. Each request gets a fresh MCP server from the handler's factory.

## Run and check

From this folder, install dependencies with `npm install`, run `npm run typecheck`, then start the Worker with `npm run dev`. Connect MCP Inspector to the local `/mcp` URL printed by Wrangler and list and call both tools. An invalid IANA timezone should return a tool error.

Typecheck passed, and both tools were called successfully in MCP Inspector. The Workers runtime test passed for 20 concurrent `greet` calls with different names (`npm test`: 1 test passed).

## Deploy and client checks

Authenticate with `npx wrangler login` and deploy with `npm run deploy`. The deployed tools were tested in MCP Inspector, and `greet` was called in Claude and ChatGPT. Screenshots are saved as `claude.png` and `chatgpt.png`; review them for private information before committing.
