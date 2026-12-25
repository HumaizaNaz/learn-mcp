import { Client } from "pg";
import type { TenantContext } from "./tenant";

/** Run one operation on one connection with transaction-local verified tenant context. */
export async function forTenant<T>(
  connectionString: string,
  tenant: TenantContext,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  if (!tenant.orgId || !tenant.userId) throw new Error("Verified tenant context is required");
  const client = new Client({ connectionString });
  let failed = false;
  try {
    await client.connect();
    await client.query("BEGIN");
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.orgId]);
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (failed) await client.end().catch(() => {});
    else await client.end();
  }
}
