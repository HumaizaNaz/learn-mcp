import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer() {
  // Each request gets its own server and tool registrations.
  const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });

  server.registerTool(
    "greet",
    {
      description: "Greet a person by name.",
      inputSchema: { name: z.string().trim().min(1).max(100).describe("The person's name") },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ name }) => ({ content: [{ type: "text", text: `Hello, ${name}!` }] }),
  );

  server.registerTool(
    "get_time",
    {
      description: "Get the current time in an IANA timezone; defaults to UTC.",
      inputSchema: { timezone: z.string().min(1).max(100).optional().describe("IANA timezone, for example Asia/Karachi") },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ timezone }) => {
      const zone = timezone ?? "UTC";
      try {
        const time = new Intl.DateTimeFormat("en-GB", {
          timeZone: zone, dateStyle: "full", timeStyle: "long",
        }).format(new Date());
        return { content: [{ type: "text", text: `${time} (${zone})` }] };
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return { isError: true, content: [{ type: "text", text: "Invalid timezone. Use an IANA name such as Asia/Karachi." }] };
      }
    },
  );
  return server;
}

// The handler is reusable; the factory creates a fresh server for each request.
const handler = createMcpHandler(createServer);

export default {
  fetch(request, env, ctx) {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler;
