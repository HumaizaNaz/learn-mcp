/** Identity comes from verified token claims, never from an MCP tool argument. */
export type TenantContext = { orgId: string; userId: string; role: "admin" | "member" };

export type TenantEnvelope = { orgId: string; userId: string; requestId: string };

function keyPart(value: string): string {
  if (!value || value.includes(":")) throw new Error("Invalid tenant key component");
  return value;
}

/** Names derive from verified context, never from a caller-supplied company ID. */
export function tenantKey(tenant: TenantContext, ...parts: string[]): string {
  return ["org", keyPart(tenant.orgId), ...parts.map(keyPart)].join(":");
}

export function tenantObjectName(tenant: TenantContext): string {
  return tenantKey(tenant, "user", keyPart(tenant.userId));
}

export async function resolveTenant(db: D1Database, userId: string, orgId: string): Promise<TenantContext | null> {
  if (!userId || !orgId || userId.includes(":") || orgId.includes(":")) return null;
  const row = await db.prepare('SELECT role FROM member WHERE "userId" = ? AND "organizationId" = ? LIMIT 1')
    .bind(userId, orgId).first<{ role: string }>();
  if (!row) return null;
  // Better Auth uses owner for the creator; owners have admin privileges here.
  const roles = row.role.split(",").map((role) => role.trim());
  const role = roles.includes("owner") || roles.includes("admin") ? "admin" : roles.includes("member") ? "member" : null;
  return role ? { orgId, userId, role } : null;
}

export function notePrefix(tenant: TenantContext): string {
  if (!tenant.orgId || !tenant.userId || tenant.orgId.includes(":") || tenant.userId.includes(":")) throw new Error("Invalid tenant context");
  return `org:${tenant.orgId}:user:${tenant.userId}:note:`;
}

export function canListMembers(tenant: TenantContext): boolean {
  return tenant.role === "admin";
}
