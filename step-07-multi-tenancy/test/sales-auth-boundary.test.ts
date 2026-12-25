import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ claims: { sub: "alice", org_id: "company-a" }, resolve: vi.fn(), fetch: vi.fn() }));
vi.mock("@better-auth/mcp", () => ({ requireMcpAuth: (_auth: unknown, next: (request: Request, claims: unknown) => Promise<Response>) => (request: Request) => next(request, mock.claims) }));
vi.mock("../src/tenant", () => ({ resolveTenant: mock.resolve }));
vi.mock("../src/index", () => ({ handler: { fetch: mock.fetch } }));
import { createProtectedRoute } from "../src/protected-route";

describe("protected sales tenant boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.claims = { sub: "alice", org_id: "company-a" };
    mock.fetch.mockResolvedValue(new Response("ok"));
  });

  it("passes only the verified membership context to the handler", async () => {
    const tenant = { orgId: "company-a", userId: "alice", role: "member" };
    mock.resolve.mockResolvedValue(tenant);
    const db = {} as D1Database;
    const route = createProtectedRoute({} as never, db, "http://localhost/mcp", async () => ({ tier: "shared", binding: "HYPERDRIVE" }));
    const response = await route(new Request("http://localhost/mcp", { headers: { authorization: "Bearer test" } }));
    expect(response.status).toBe(200);
    expect(mock.resolve).toHaveBeenCalledWith(db, "alice", "company-a");
    expect(mock.fetch.mock.calls[0][1].authInfo.extra.tenant).toEqual(tenant);
  });

  it("does not call the handler when membership is missing", async () => {
    mock.resolve.mockResolvedValue(null);
    const route = createProtectedRoute({} as never, {} as D1Database, "http://localhost/mcp");
    expect((await route(new Request("http://localhost/mcp"))).status).toBe(403);
    expect(mock.fetch).not.toHaveBeenCalled();
  });
  it("fails closed when the company has no registered database", async () => {
    mock.resolve.mockResolvedValue({ orgId: "company-a", userId: "alice", role: "member" });
    const route = createProtectedRoute({} as never, {} as D1Database, "http://localhost/mcp", async () => null);
    expect((await route(new Request("http://localhost/mcp"))).status).toBe(503);
    expect(mock.fetch).not.toHaveBeenCalled();
  });
});
