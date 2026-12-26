import {defineConfig} from 'vitest/config';
import {cloudflareTest} from '@cloudflare/vitest-plugin';
if (process.env.HYPERDRIVE_MCP_APPROVED !== 'verified-step06' || !process.env.MCP_TEST_OWNER_URL) throw new Error('Use the guarded launcher.');
export default defineConfig({plugins:[cloudflareTest({wrangler:{configPath:'./wrangler.jsonc'},miniflare:{bindings:{MCP_TEST_OWNER_URL:process.env.MCP_TEST_OWNER_URL}}})],test:{include:['test/hyperdrive-mcp.integration.test.ts'],fileParallelism:false}});
