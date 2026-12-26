// Review draft: only the guarded launcher should supply these test-only bindings.
import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

if (process.env.MCP_ISOLATION_APPROVED !== "verified-disposable-branch" || !process.env.MCP_TEST_OWNER_URL || !process.env.MCP_TEST_CONNECTOR_URL) {
  throw new Error("Use the reviewed disposable-branch launcher; test bindings are unavailable.");
}

export default defineConfig({
  plugins: [cloudflareTest({
    config: false,
    main: "./src/index.ts",
    remoteBindings: false,
    miniflare: {
      compatibilityDate: "2026-12-04",
      d1Databases: { AUTH_DB: "mcp-isolation-local-only" },
      bindings: { DATABASE_URL: process.env.MCP_TEST_CONNECTOR_URL, MCP_TEST_OWNER_URL: process.env.MCP_TEST_OWNER_URL },
    },
  })],
  test: { include: [process.env.MCP_SOCKET_REPRO === "true" ? "test/socket-repro.integration.test.ts" : "test/mcp-isolation.integration.test.ts"], fileParallelism: false },
});
