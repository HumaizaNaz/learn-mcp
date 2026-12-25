import { env } from "cloudflare:workers";
import { Client } from "pg";
import { expect, it } from "vitest";

it("opens and closes one connector socket after a read-only query", async () => {
  const client = new Client({ connectionString: env.DATABASE_URL });
  try {
    await client.connect();
    expect((await client.query("SELECT 1 AS value")).rows[0].value).toBe(1);
  } finally {
    await client.end();
  }
}, 30000);
