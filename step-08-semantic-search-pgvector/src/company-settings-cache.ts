import { z } from "zod";
import { tenantKey, type TenantContext } from "./tenant";

// KV is eventually consistent. These settings must not control authorization.
const CACHE_SECONDS = 60;
const settingsSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  fiscal_year_start: z.number().int().min(1).max(12),
  sales_threshold: z.union([z.string().regex(/^\d+(?:\.\d{1,2})?$/), z.number().finite().nonnegative()]),
}).strict();
const entrySchema = z.object({ orgId: z.string(), settings: settingsSchema }).strict();
export type CompanySettings = z.infer<typeof settingsSchema>;

export async function getCompanySettingsCached(
  kv: KVNamespace,
  tenant: TenantContext,
  load: () => Promise<CompanySettings | null>,
): Promise<CompanySettings | null> {
  const key = tenantKey(tenant, "settings");
  try {
    const entry = entrySchema.safeParse(await kv.get(key, { type: "json", cacheTtl: CACHE_SECONDS }));
    if (entry.success && entry.data.orgId === tenant.orgId) return entry.data.settings;
  } catch {
    // A cache failure must not prevent an authorized database read.
  }
  const settings = await load();
  if (settings !== null) {
    const parsed = settingsSchema.parse(settings);
    try { await kv.put(key, JSON.stringify({ orgId: tenant.orgId, settings: parsed }), { expirationTtl: CACHE_SECONDS }); }
    catch { /* The database remains the source of truth. */ }
    return parsed;
  }
  return null;
}

export async function invalidateCompanySettings(kv: KVNamespace, tenant: TenantContext): Promise<boolean> {
  try { await kv.delete(tenantKey(tenant, "settings")); return true; }
  catch { return false; }
}
