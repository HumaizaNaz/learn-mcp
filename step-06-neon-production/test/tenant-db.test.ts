import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ connect: vi.fn(), query: vi.fn(), end: vi.fn(), clients: [] as unknown[] }));
vi.mock("pg", () => ({
  Client: class {
    connect = mock.connect;
    query = mock.query;
    end = mock.end;
    constructor() { mock.clients.push(this); }
  },
}));

import { forTenant } from "../src/tenant-db";

const tenant = { orgId: "company-a", userId: "user-a", role: "member" as const };

beforeEach(() => {
  vi.resetAllMocks();
  mock.clients.length = 0;
  mock.connect.mockResolvedValue(undefined);
  mock.query.mockResolvedValue(undefined);
  mock.end.mockResolvedValue(undefined);
});

describe("tenant transaction helper", () => {
  it("sets local tenant context, uses one client, commits, and closes it", async () => {
    const result = await forTenant("test-connection", tenant, async (client) => {
      expect(client).toBe(mock.clients[0]);
      await client.query("SELECT 1");
      return "done";
    });
    expect(result).toBe("done");
    expect(mock.query.mock.calls).toEqual([
      ["BEGIN"],
      ["SELECT set_config('app.tenant_id', $1, true)", ["company-a"]],
      ["SELECT 1"],
      ["COMMIT"],
    ]);
    expect(mock.connect).toHaveBeenCalledOnce();
    expect(mock.end).toHaveBeenCalledOnce();
    expect(mock.query.mock.invocationCallOrder.at(-1)).toBeLessThan(mock.end.mock.invocationCallOrder[0]);
  });

  it("rolls back and closes after an operation fails", async () => {
    const failure = new Error("operation failed");
    await expect(forTenant("test", tenant, async () => { throw failure; })).rejects.toBe(failure);
    expect(mock.query.mock.calls.map((call) => call[0])).toEqual(["BEGIN", "SELECT set_config('app.tenant_id', $1, true)", "ROLLBACK"]);
    expect(mock.end).toHaveBeenCalledOnce();
  });

  it("closes after connect fails without beginning a transaction", async () => {
    const failure = new Error("connect failed");
    mock.connect.mockRejectedValue(failure);
    mock.end.mockRejectedValue(new Error("close failed"));
    await expect(forTenant("test", tenant, async () => {})).rejects.toBe(failure);
    expect(mock.query).not.toHaveBeenCalled();
    expect(mock.end).toHaveBeenCalledOnce();
  });

  it("preserves the operation error when rollback and cleanup fail", async () => {
    const failure = new Error("operation failed");
    mock.query.mockImplementation(async (sql: string) => { if (sql === "ROLLBACK") throw new Error("rollback failed"); });
    mock.end.mockRejectedValue(new Error("close failed"));
    await expect(forTenant("test", tenant, async () => { throw failure; })).rejects.toBe(failure);
    expect(mock.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mock.end).toHaveBeenCalledOnce();
  });

  it("reports cleanup failure after a successful commit", async () => {
    const failure = new Error("close failed");
    mock.end.mockRejectedValue(failure);
    await expect(forTenant("test", tenant, async () => "done")).rejects.toBe(failure);
    expect(mock.query).toHaveBeenCalledWith("COMMIT");
    expect(mock.query).not.toHaveBeenCalledWith("ROLLBACK");
  });

  it("rolls back if tenant context setup or commit fails", async () => {
    for (const step of ["SELECT set_config('app.tenant_id', $1, true)", "COMMIT"]) {
      mock.query.mockReset();
      const failure = new Error(`${step} failed`);
      mock.query.mockImplementation(async (sql: string) => { if (sql === step) throw failure; });
      await expect(forTenant("test", tenant, async () => "done")).rejects.toBe(failure);
      expect(mock.query).toHaveBeenCalledWith("ROLLBACK");
    }
  });

  it("rejects missing tenant context before creating a client", async () => {
    await expect(forTenant("test", { ...tenant, orgId: "" }, async () => {})).rejects.toThrow("Verified tenant context is required");
    expect(mock.clients).toHaveLength(0);
  });
});
