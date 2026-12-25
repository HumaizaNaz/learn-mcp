import "./zod-init";
import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { canListMembers } from "./tenant";
import { forTenant } from "./tenant-db";
import { compareRevenue, salesQuestions, type SalesQuestion } from "./sales-queries";
import { listOrders, salesSummary } from "./order-queries";
import { createOrder, fingerprint, OrderError } from "./create-order";
import { createCandidateApp } from "./candidate-app";

const response = (data: Record<string, unknown>) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }], structuredContent: data });
const description = {
  customers: "Company-scoped customers; primary key (org_id, customer_id), email unique per company.",
  categories: "Company-scoped product categories; primary key (org_id, category_id).",
  products: "Company-scoped products with the current catalog price; composite foreign key to categories.",
  orders: "Company-scoped orders; composite foreign key to customers.",
  order_items: "Order lines; composite foreign keys to orders and products. unit_price is the historical sale price.",
};

function createServer(context: { authInfo?: { extra?: Record<string, unknown> } }) {
  const identity = z.string().min(1).refine((value) => value.trim() === value && !value.includes(":"));
  const parsedTenant = z.object({ orgId: identity, userId: identity, role: z.enum(["admin", "member"]) }).safeParse(context.authInfo?.extra?.tenant);
  if (!parsedTenant.success) throw new Error("Authenticated tenant context is required");
  const tenant = parsedTenant.data;
  const server = new McpServer({ name: "learn-mcp-step-05", version: "1.0.0" });
  const readonly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  server.registerTool("describe_schema", {
    description: "Explain the sales tables, their keys, relationships, and historical price.", inputSchema: {}, annotations: readonly,
  }, async () => response({ tables: description, note: "Every relationship includes org_id. The staging schema retains the imported spreadsheet and normalization steps." }));

  const names = Object.keys(salesQuestions) as [SalesQuestion, ...SalesQuestion[]];
  server.registerTool("answer_business_question", {
    description: "Answer one predefined sales question for the signed-in company. Choose a question from the enum; never supply SQL.",
    inputSchema: { question: z.enum(names).describe("The sales question to answer") }, annotations: readonly,
  }, async ({ question }) => {
    const rows = await forTenant(env.HYPERDRIVE.connectionString, tenant, async (client) =>
      (await client.query(salesQuestions[question], [tenant.orgId])).rows,
    );
    return response({ question, rows });
  });

  server.registerTool("compare_designs", {
    description: "Compare monthly revenue from the imported spreadsheet and normalized tables, and find inconsistent customer cities.",
    inputSchema: {}, annotations: readonly,
  }, async () => {
    const { flat, normalized, anomalies } = await forTenant(env.HYPERDRIVE.connectionString, tenant, async (client) => {
      const flat = (await client.query(compareRevenue.flat, [tenant.orgId])).rows;
      const normalized = (await client.query(compareRevenue.normalized, [tenant.orgId])).rows;
      const anomalies = (await client.query(compareRevenue.anomalies, [tenant.orgId])).rows;
      return { flat, normalized, anomalies };
    });
    return response({ flat, normalized, anomalies, revenueMatches: JSON.stringify(flat) === JSON.stringify(normalized), note: "Historical prices are kept on order lines. Conflicting imported customer facts need human review." });
  });

  const orderId = z.number().int().min(1).max(2147483647);
  server.registerTool("list_orders", {
    description: "List the signed-in company's orders by date, customer or product. Use nextCursor as after for the next page, keeping filters unchanged.",
    inputSchema: {
      limit: z.number().int().min(1).max(100).default(20),
      after: orderId.optional(), customerId: orderId.optional(), productId: orderId.optional(),
      from: z.iso.date().optional(), to: z.iso.date().optional(),
    }, annotations: readonly,
  }, async (filters) => {
    if (filters.from && filters.to && filters.from > filters.to) {
      return { isError: true, content: [{ type: "text" as const, text: "The start date must not be after the end date." }] };
    }
    const result = await forTenant(env.HYPERDRIVE.connectionString, tenant, (client) => listOrders(client, tenant.orgId, filters));
    return response(result);
  });

  server.registerTool("get_sales_summary", {
    description: "Summarize the signed-in company's historical sales revenue by month, product or customer. Results indicate when the limit truncates them.",
    inputSchema: { group: z.enum(["month", "product", "customer"]) }, annotations: readonly,
  }, async ({ group }) => {
    const result = await forTenant(env.HYPERDRIVE.connectionString, tenant, (client) => salesSummary(client, tenant.orgId, group));
    return response({ group, ...result });
  });

  server.registerTool("create_order", {
    description: "Record a sales order for the signed-in company. Use a new UUID retryKey for each intended order and reuse it unchanged when retrying that order. This records an order; it does not charge a payment.",
    inputSchema: {
      customerId: orderId, orderDate: z.iso.date(),
      items: z.array(z.object({ productId: orderId, quantity: z.number().int().min(1).max(100000) }).strict()).min(1).max(50),
      retryKey: z.uuid(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    if (new Set(input.items.map((item) => item.productId)).size !== input.items.length) {
      return { isError: true, content: [{ type: "text" as const, text: "Each product may appear only once; combine its quantities." }] };
    }
    try {
      const hash = await fingerprint(input);
      const result = await forTenant(env.HYPERDRIVE.connectionString, tenant, (client) => createOrder(client, tenant, input, hash));
      return response(result);
    } catch (error) {
      const message = error instanceof OrderError && error.code === "not_found" ? "Customer or product was not found." :
        error instanceof OrderError && error.code === "retry_conflict" ? "This retry key was already used for a different order." :
        "The order could not be confirmed. Retry with the same retry key and unchanged details.";
      return { isError: true, content: [{ type: "text" as const, text: message }] };
    }
  });

  server.registerTool("list_company_members", {
    description: "List members and roles of the current company; available only to admins.", inputSchema: {}, annotations: readonly,
  }, async () => {
    if (!canListMembers(tenant)) return { isError: true, content: [{ type: "text" as const, text: "Forbidden: an administrator role is required." }] };
    const rows = await env.AUTH_DB.prepare('SELECT "userId", role FROM member WHERE "organizationId" = ? ORDER BY "userId" LIMIT 100').bind(tenant.orgId).all();
    return response({ members: rows.results });
  });
  return server;
}

export const handler = createMcpHandler(createServer);
export default {
  async fetch(request, bindings) {
    if (bindings.AUTH_READY !== "true" || !bindings.BETTER_AUTH_SECRET || bindings.BETTER_AUTH_SECRET.length < 32) {
      return new Response("Step 06 setup is incomplete", { status: 503 });
    }
    return createCandidateApp(bindings.AUTH_DB, bindings.AUTH_BASE_URL, bindings.BETTER_AUTH_SECRET, bindings.AUTH_RATE_LIMIT)(request);
  },
} satisfies ExportedHandler<Env>;
