/** Identity comes from verified token claims, never from an MCP tool argument. */
export type TenantContext = { orgId: string; userId: string; role: "admin" | "member" };

export async function resolveTenant(db: D1Database, userId: string, orgId: string): Promise<TenantContext | null> {
  if (!userId || !orgId || userId.includes(":") || orgId.includes(":")) return null;
  const row = await db.prepare('SELECT role FROM member WHERE "userId" = ? AND "organizationId" = ? LIMIT 1')
    .bind(userId, orgId).first<{ role: string }>();
  if (!row) return null;
  // Better Auth uses owner for the creator; owners have admin privileges here.
  const role = row.role === "owner" || row.role === "admin" ? "admin" : row.role === "member" ? "member" : null;
  return role ? { orgId, userId, role } : null;
}

export function notePrefix(tenant: TenantContext): string {
  if (!tenant.orgId || !tenant.userId || tenant.orgId.includes(":") || tenant.userId.includes(":")) throw new Error("Invalid tenant context");
  return `org:${tenant.orgId}:user:${tenant.userId}:note:`;
}

export function canListMembers(tenant: TenantContext): boolean {
  return tenant.role === "admin";
}
