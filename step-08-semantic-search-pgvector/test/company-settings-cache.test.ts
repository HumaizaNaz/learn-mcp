import { describe, expect, it, vi } from "vitest";
import { getCompanySettingsCached, invalidateCompanySettings } from "../src/company-settings-cache";
import type { TenantContext } from "../src/tenant";

const a: TenantContext = { orgId: "company-a", userId: "alice", role: "member" };
const b: TenantContext = { orgId: "company-b", userId: "bob", role: "member" };
const settings = { currency: "USD", fiscal_year_start: 1, sales_threshold: "100.00" };
function mockKv() {
  const entries = new Map<string, string>();
  const get = vi.fn(async (key: string) => entries.has(key) ? JSON.parse(entries.get(key)!) : null);
  const put = vi.fn(async (key: string, value: string) => { entries.set(key, value); });
  const del = vi.fn(async (key: string) => { entries.delete(key); });
  return { kv: { get, put, delete: del } as unknown as KVNamespace, entries, get, put, del };
}
describe("company settings KV cache", () => {
  it("loads on a miss, caches briefly, then serves the same tenant from KV", async () => {
    const { kv, get, put } = mockKv(); const load = vi.fn(async () => settings);
    expect(await getCompanySettingsCached(kv, a, load)).toEqual(settings);
    expect(await getCompanySettingsCached(kv, a, load)).toEqual(settings);
    expect(load).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("org:company-a:settings", { type: "json", cacheTtl: 60 });
    expect(put.mock.calls[0][2]).toEqual({ expirationTtl: 60 });
  });
  it("keeps companies separate and refuses an entry carrying another company", async () => {
    const { kv, entries } = mockKv();
    await getCompanySettingsCached(kv, a, async () => settings);
    const other = { ...settings, currency: "EUR" };
    expect(await getCompanySettingsCached(kv, b, async () => other)).toEqual(other);
    entries.set("org:company-b:settings", JSON.stringify({ orgId: a.orgId, settings }));
    const load = vi.fn(async () => other);
    expect(await getCompanySettingsCached(kv, b, load)).toEqual(other);
    expect(load).toHaveBeenCalledOnce();
  });
  it("falls back to the database on cache read or write failure", async () => {
    const { kv, get, put } = mockKv();
    get.mockRejectedValueOnce(new Error("kv unavailable")); put.mockRejectedValueOnce(new Error("kv unavailable"));
    expect(await getCompanySettingsCached(kv, a, async () => settings)).toEqual(settings);
  });
  it("does not cache an absent settings row and reports failed invalidation", async () => {
    const { kv, put, del } = mockKv();
    expect(await getCompanySettingsCached(kv, a, async () => null)).toBeNull();
    expect(put).not.toHaveBeenCalled();
    del.mockRejectedValueOnce(new Error("kv unavailable"));
    expect(await invalidateCompanySettings(kv, a)).toBe(false);
    expect(await invalidateCompanySettings(kv, a)).toBe(true);
    expect(del).toHaveBeenCalledWith("org:company-a:settings");
  });
});
