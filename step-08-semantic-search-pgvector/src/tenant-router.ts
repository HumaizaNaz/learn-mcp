import { forTenant } from "./tenant-db";
import type { TenantContext } from "./tenant";

export type TenantRoute = { tier: "shared" | "enterprise"; binding: "HYPERDRIVE" | "HYPERDRIVE_ENTERPRISE" };
type DatabaseBinding = { connectionString: string };
export type TenantBindings = { HYPERDRIVE: DatabaseBinding; HYPERDRIVE_ENTERPRISE?: DatabaseBinding };

/** The shared registry is queried under the same transaction-local RLS as business data. */
export async function resolveTenantRoute(bindings: TenantBindings, tenant: TenantContext): Promise<TenantRoute | null> {
  return forTenant(bindings.HYPERDRIVE.connectionString, tenant, async (client) => {
    const result = await client.query<{ tier: string; binding_name: string }>(
      "SELECT tier, binding_name FROM public.tenant_registry WHERE org_id = $1 AND enabled = true", [tenant.orgId],
    );
    const row = result.rows[0];
    if (row?.tier === "shared" && row.binding_name === "HYPERDRIVE") return { tier: "shared", binding: "HYPERDRIVE" };
    if (row?.tier === "enterprise" && row.binding_name === "HYPERDRIVE_ENTERPRISE" && bindings.HYPERDRIVE_ENTERPRISE) {
      return { tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE" };
    }
    return null;
  });
}

export function tenantConnection(bindings: TenantBindings, route: TenantRoute): string {
  if (route.tier === "shared" && route.binding === "HYPERDRIVE") return bindings.HYPERDRIVE.connectionString;
  if (route.tier === "enterprise" && route.binding === "HYPERDRIVE_ENTERPRISE" && bindings.HYPERDRIVE_ENTERPRISE) return bindings.HYPERDRIVE_ENTERPRISE.connectionString;
  throw new Error("Tenant database is unavailable");
}
