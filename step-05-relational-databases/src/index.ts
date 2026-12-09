import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { neon } from "@neondatabase/serverless";
import { z } from "zod";
import { canListMembers, type TenantContext } from "./tenant";
import { compareRevenue, salesQuestions, type SalesQuestion } from "./sales-queries";

const response = (data: Record<string, unknown>) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }], structuredContent: data });
const description = {
  customers: "Company-scoped customers; primary key (org_id, customer_id), email unique per company.",
  categories: "Company-scoped product categories; primary key (org_id, category_id).",
  products: "Company-scoped products with the current catalog price; composite foreign key to categories.",
  orders: "Company-scoped orders; composite foreign key to customers.",
  order_items: "Order lines; composite foreign keys to orders and products. unit_price is the historical sale price.",
};

function createServer(context: { authInfo?: { extra?: Record<string, unknown> } }) {
  const tenant = context.authInfo?.extra?.tenant as TenantContext | undefined;
  if (!tenant) throw new Error("Authenticated tenant context is required");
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
    const sql = neon(env.DATABASE_URL);
    const rows = await sql.query(salesQuestions[question], [tenant.orgId]);
    return response({ question, rows });
  });

  server.registerTool("compare_designs", {
    description: "Compare monthly revenue from the imported spreadsheet and normalized tables, and find inconsistent customer cities.",
    inputSchema: {}, annotations: readonly,
  }, async () => {
    const sql = neon(env.DATABASE_URL);
    const [flat, normalized, anomalies] = await Promise.all([
      sql.query(compareRevenue.flat, [tenant.orgId]), sql.query(compareRevenue.normalized, [tenant.orgId]), sql.query(compareRevenue.anomalies, [tenant.orgId]),
    ]);
    return response({ flat, normalized, anomalies, revenueMatches: JSON.stringify(flat) === JSON.stringify(normalized), note: "Historical prices are kept on order lines. Conflicting imported customer facts need human review." });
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
    if (bindings.AUTH_READY !== "true" || !bindings.BETTER_AUTH_SECRET || !bindings.AUTH_BASE_URL || !bindings.AUTH_RATE_LIMIT || !bindings.DATABASE_URL) {
      return new Response("Step 05 setup is incomplete", { status: 503 });
    }
    const { createCandidateApp } = await import("./candidate-app");
    return createCandidateApp(bindings.AUTH_DB, bindings.AUTH_BASE_URL, bindings.BETTER_AUTH_SECRET, bindings.AUTH_RATE_LIMIT)(request);
  },
} satisfies ExportedHandler<Env>;
