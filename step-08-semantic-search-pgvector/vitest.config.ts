import { defineConfig, configDefaults } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

// Unit tests never connect to this placeholder; live tests use a separate config.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = "postgres://test:test@127.0.0.1:1/test";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE = "postgres://test:test@127.0.0.1:1/test";

export default defineConfig({
  plugins: [cloudflareTest({ remoteBindings: false, wrangler: { configPath: "./wrangler.jsonc" } })],
  test: { fileParallelism: false, exclude: [...configDefaults.exclude, "test/mcp-isolation.integration.test.ts", "test/socket-repro.integration.test.ts", "test/hyperdrive-live.integration.test.ts", "test/hyperdrive-mcp.integration.test.ts", "test/disposable-mcp-matrix.integration.test.ts", "test/disposable-mcp-mutant.integration.test.ts", "test/disposable-onboarding.integration.test.ts"] },
});
