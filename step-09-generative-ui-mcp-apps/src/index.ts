import "./zod-init";
import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { ORDERS_TABLE_HTML, ORDER_FORM_HTML, SALES_CHART_HTML } from "./generated/widgets";
import { canListMembers } from "./tenant";
import { forTenant } from "./tenant-db";
import { resolveTenantRoute, tenantConnection, type TenantBindings } from "./tenant-router";
import { compareRevenue, salesQuestions, type SalesQuestion } from "./sales-queries";
import { listOrders, salesSummary } from "./order-queries";
import { createOrder, fingerprint, OrderError } from "./create-order";
import { createCandidateApp } from "./candidate-app";
import { getCompanySettingsCached, invalidateCompanySettings, type CompanySettings } from "./company-settings-cache";
import type { MemberOperations } from "./member-operations";
import { createEmbedder, type EmbeddingEnv } from "./embed";
import { findProductsByMeaning, MAX_POLICY_CHARS, replacePolicyDocument, searchSalesPolicy, splitPolicyRules } from "./policies";

const response = (data: Record<string, unknown>) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }], structuredContent: data });
const description = {
  customers: "Company-scoped customers; primary key (org_id, customer_id), email unique per company.",
  categories: "Company-scoped product categories; primary key (org_id, category_id).",
  products: "Company-scoped products with the current catalog price; composite foreign key to categories.",
  orders: "Company-scoped orders; composite foreign key to customers.",
  order_items: "Order lines; composite foreign keys to orders and products. unit_price is the historical sale price.",
  policy_documents: "Company-scoped sales policy documents; primary key (org_id, document_id), forced RLS.",
  policy_passages: "One numbered rule per row with a 1024-dim bge-m3 embedding vector and forced RLS.",
};

function createServer(context: { authInfo?: { extra?: Record<string, unknown> } }) {
  const identity = z.string().min(1).refine((value) => value.trim() === value && !value.includes(":"));
  const parsedTenant = z.object({ orgId: identity, userId: identity, role: z.enum(["admin", "member"]) }).safeParse(context.authInfo?.extra?.tenant);
  if (!parsedTenant.success) throw new Error("Authenticated tenant context is required");
  const tenant = parsedTenant.data;
  const parsedRoute = z.discriminatedUnion("tier", [
    z.object({ tier: z.literal("shared"), binding: z.literal("HYPERDRIVE") }),
    z.object({ tier: z.literal("enterprise"), binding: z.literal("HYPERDRIVE_ENTERPRISE") }),
  ]).safeParse(context.authInfo?.extra?.route);
  if (!parsedRoute.success) throw new Error("Authenticated tenant route is required");
  const connection = () => tenantConnection(env as TenantBindings, parsedRoute.data);
  const server = new McpServer({ name: "learn-mcp-step-09", version: "1.0.0" });
  const readonly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const UI_URIS = {
    ordersTable: "ui://stockroom/orders-table.html",
    salesChart: "ui://stockroom/sales-chart.html",
    orderForm: "ui://stockroom/order-form.html",
  } as const;

  for (const [name, uri, html, description] of [
    ["Orders Table", UI_URIS.ordersTable, ORDERS_TABLE_HTML, "Interactive table of the signed-in company's sales orders with filter, inspect, and pagination."],
    ["Sales Chart", UI_URIS.salesChart, SALES_CHART_HTML, "Interactive revenue bar chart with month, product, and customer grouping switches."],
    ["Order Form", UI_URIS.orderForm, ORDER_FORM_HTML, "Interactive order-entry form that calls create_order with an idempotency retry key."],
  ] as const) {
    registerAppResource(
      server,
      name,
      uri,
      { description, mimeType: RESOURCE_MIME_TYPE },
      async () => ({
        contents: [{
          uri,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: { ui: { csp: {} } },
        }],
      }),
    );
  }

  server.registerTool("describe_schema", {
    description: "Explain the sales tables, their keys, relationships, and historical price.", inputSchema: {}, annotations: readonly,
  }, async () => response({ tables: description, note: "Every relationship includes org_id. The staging schema retains the imported spreadsheet and normalization steps." }));

  const names = Object.keys(salesQuestions) as [SalesQuestion, ...SalesQuestion[]];
  server.registerTool("answer_business_question", {
    description: "Answer one predefined sales question for the signed-in company. Choose a question from the enum; never supply SQL.",
    inputSchema: { question: z.enum(names).describe("The sales question to answer") }, annotations: readonly,
  }, async ({ question }) => {
    const rows = await forTenant(connection(), tenant, async (client) =>
      (await client.query(salesQuestions[question], [tenant.orgId])).rows,
    );
    return response({ question, rows });
  });

  server.registerTool("compare_designs", {
    description: "Compare monthly revenue from the imported spreadsheet and normalized tables, and find inconsistent customer cities.",
    inputSchema: {}, annotations: readonly,
  }, async () => {
    const { flat, normalized, anomalies } = await forTenant(connection(), tenant, async (client) => {
      const flat = (await client.query(compareRevenue.flat, [tenant.orgId])).rows;
      const normalized = (await client.query(compareRevenue.normalized, [tenant.orgId])).rows;
      const anomalies = (await client.query(compareRevenue.anomalies, [tenant.orgId])).rows;
      return { flat, normalized, anomalies };
    });
    return response({ flat, normalized, anomalies, revenueMatches: JSON.stringify(flat) === JSON.stringify(normalized), note: "Historical prices are kept on order lines. Conflicting imported customer facts need human review." });
  });

  const orderId = z.number().int().min(1).max(2147483647);
  registerAppTool(server, "list_orders", {
    description: "Show an interactive Orders Table widget listing the signed-in company's orders by date, customer or product. Pick this tool when the user wants to browse, filter, inspect, or page through orders. Use nextCursor as after for the next page, keeping filters unchanged.",
    inputSchema: {
      limit: z.number().int().min(1).max(100).default(20),
      after: orderId.optional(), customerId: orderId.optional(), productId: orderId.optional(),
      from: z.iso.date().optional(), to: z.iso.date().optional(),
    },
    annotations: readonly,
    _meta: { ui: { resourceUri: UI_URIS.ordersTable } },
  }, async (filters) => {
    if (filters.from && filters.to && filters.from > filters.to) {
      return { isError: true, content: [{ type: "text" as const, text: "The start date must not be after the end date." }] };
    }
    const result = await forTenant(connection(), tenant, (client) => listOrders(client, tenant.orgId, filters));
    return response(result);
  });

  registerAppTool(server, "get_sales_summary", {
    description: "Show an interactive Sales Chart widget summarizing the signed-in company's historical sales revenue by month, product or customer. Pick this tool when the user asks for a chart, graph, visual trend, or revenue breakdown. Results indicate when the limit truncates them.",
    inputSchema: { group: z.enum(["month", "product", "customer"]) },
    annotations: readonly,
    _meta: { ui: { resourceUri: UI_URIS.salesChart } },
  }, async ({ group }) => {
    const result = await forTenant(connection(), tenant, (client) => salesSummary(client, tenant.orgId, group));
    return response({ group, ...result });
  });

  registerAppTool(server, "open_order_form", {
    description: "Open an interactive Create Sales Order form widget so the user can enter customer ID, product ID, quantity, and date and submit create_order directly from the chat. Pick this tool when the user wants an order form or asks to place a new order without giving all details yet.",
    inputSchema: {
      customerId: orderId.optional(),
      productId: orderId.optional(),
      quantity: z.number().int().min(1).max(100000).optional(),
      orderDate: z.iso.date().optional(),
    },
    annotations: readonly,
    _meta: { ui: { resourceUri: UI_URIS.orderForm } },
  }, async (prefill) => response({
    ready: true,
    note: "Fill out the Create Sales Order form and click Submit Order. No payment is charged.",
    prefill,
  }));

  registerAppTool(server, "create_order", {
    description: "Record a sales order for the signed-in company and show the Order Form widget with confirmation. Use a new UUID retryKey for each intended order and reuse it unchanged when retrying that order. This records an order; it does not charge a payment.",
    inputSchema: {
      customerId: orderId, orderDate: z.iso.date(),
      items: z.array(z.object({ productId: orderId, quantity: z.number().int().min(1).max(100000) }).strict()).min(1).max(50),
      retryKey: z.uuid(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: UI_URIS.orderForm } },
  }, async (input) => {
    if (new Set(input.items.map((item) => item.productId)).size !== input.items.length) {
      return { isError: true, content: [{ type: "text" as const, text: "Each product may appear only once; combine its quantities." }] };
    }
    try {
      const hash = await fingerprint(input);
      const result = await forTenant(connection(), tenant, (client) => createOrder(client, tenant, input, hash));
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
  server.registerTool("list_my_companies", {
    description: "List your companies. To work in another company, reconnect and select it during sign-in.",
    inputSchema: {}, annotations: readonly,
  }, async () => {
    const result = await env.AUTH_DB.prepare('SELECT o.name, o.slug, m.role FROM member m JOIN organization o ON o.id = m."organizationId" WHERE m."userId" = ? ORDER BY o.name LIMIT 100').bind(tenant.userId).all();
    return response({ companies: result.results, note: "Reconnect to choose another company." });
  });
  const memberOps = context.authInfo?.extra?.memberOps as MemberOperations | undefined;
  for (const action of ["invite", "remove"] as const) {
    server.registerTool(`${action}_member`, {
      description: action === "invite" ? "Invite an email address to the current company as a member. Administrators only; no email is sent." : "Remove a member by email from the current company. Administrators only; owners are protected by organization rules.",
      inputSchema: { email: z.email().max(254) },
      annotations: { readOnlyHint: false, destructiveHint: action === "remove", idempotentHint: false, openWorldHint: false },
    }, async ({ email }) => {
      if (tenant.role !== "admin" || !memberOps) return { isError: true, content: [{ type: "text" as const, text: "Forbidden: a current administrator session is required." }] };
      try { return response(await memberOps[action](email)); }
      catch { return { isError: true, content: [{ type: "text" as const, text: "The member operation was not permitted or could not be completed. Check your session and company permissions." }] }; }
    });
  }
  server.registerTool("get_company_settings", {
    description: "Read the current company's currency, fiscal year start month and sales threshold.", inputSchema: {}, annotations: readonly,
  }, async () => {
    try {
      const settings = await getCompanySettingsCached(env.COMPANY_SETTINGS, tenant, () => forTenant(connection(), tenant, async (client) =>
        (await client.query<CompanySettings>('SELECT currency, fiscal_year_start, sales_threshold FROM public.company_settings WHERE org_id = $1', [tenant.orgId])).rows[0] ?? null));
      return response({ settings });
    } catch { return { isError: true, content: [{ type: "text" as const, text: "Company settings are unavailable. Try again later." }] }; }
  });
  server.registerTool("update_company_settings", {
    description: "Set the current company's currency, fiscal year start month and sales threshold. Administrators only.",
    inputSchema: {
      currency: z.string().regex(/^[A-Z]{3}$/), fiscalYearStart: z.number().int().min(1).max(12),
      salesThreshold: z.number().finite().min(0).max(999999999999.99).multipleOf(0.01),
    }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ currency, fiscalYearStart, salesThreshold }) => {
    if (tenant.role !== "admin") return { isError: true, content: [{ type: "text" as const, text: "Forbidden: an administrator role is required." }] };
    try {
      await forTenant(connection(), tenant, (client) => client.query(
        'INSERT INTO public.company_settings (org_id, currency, fiscal_year_start, sales_threshold) VALUES ($1, $2, $3, $4) ON CONFLICT (org_id) DO UPDATE SET currency = EXCLUDED.currency, fiscal_year_start = EXCLUDED.fiscal_year_start, sales_threshold = EXCLUDED.sales_threshold',
        [tenant.orgId, currency, fiscalYearStart, salesThreshold]));
      const invalidated = await invalidateCompanySettings(env.COMPANY_SETTINGS, tenant);
      return response({ currency, fiscalYearStart, salesThreshold, ...(invalidated ? {} : { cacheWarning: "Settings were saved, but cached values may remain temporarily stale." }) });
    } catch { return { isError: true, content: [{ type: "text" as const, text: "Company settings could not be saved. Try again later." }] }; }
  });
  server.registerTool("search_sales_policy", {
    description: "Search the signed-in company's sales policy documents by meaning. Always cite the exact documentId and line number for every rule you use. If abstained is true, tell the user the policies do not cover the question.",
    inputSchema: {
      question: z.string().trim().min(2).max(500).describe("The policy question in natural language"),
    }, annotations: readonly,
  }, async ({ question }) => {
    try {
      const [queryEmbedding] = await createEmbedder(env as EmbeddingEnv)([question]);
      const result = await forTenant(connection(), tenant, (client) => searchSalesPolicy(client, tenant.orgId, queryEmbedding));
      return response(result);
    } catch {
      return { isError: true, content: [{ type: "text" as const, text: "Policy search is temporarily unavailable. Try again later." }] };
    }
  });

  server.registerTool("find_products", {
    description: "Find products in the signed-in company's catalog by meaning using their descriptions (for example, cold storage or vaccine transport). Cite product names and prices returned by the tool.",
    inputSchema: {
      query: z.string().trim().min(2).max(300).describe("What kind of product the user is looking for"),
      limit: z.number().int().min(1).max(20).default(5),
    }, annotations: readonly,
  }, async ({ query, limit }) => {
    try {
      const [queryEmbedding] = await createEmbedder(env as EmbeddingEnv)([query]);
      const result = await forTenant(connection(), tenant, (client) => findProductsByMeaning(client, tenant.orgId, queryEmbedding, { limit }));
      return response(result);
    } catch {
      return { isError: true, content: [{ type: "text" as const, text: "Product search is temporarily unavailable. Try again later." }] };
    }
  });

  server.registerTool("add_policy_document", {
    description: "Store or replace a sales policy document for the signed-in company. Splits content into one passage per non-empty line, embeds each line, and replaces the previous version in one transaction. Administrators only.",
    inputSchema: {
      documentId: z.string().min(1).max(80).regex(/^[a-z0-9][a-z0-9._-]*$/),
      title: z.string().trim().min(1).max(160),
      content: z.string().min(1).max(MAX_POLICY_CHARS).describe("Numbered policy rules, one rule per line"),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ documentId, title, content }) => {
    if (tenant.role !== "admin") return { isError: true, content: [{ type: "text" as const, text: "Forbidden: an administrator role is required." }] };
    let rules;
    try { rules = splitPolicyRules(content); }
    catch (error) { return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Invalid policy document." }] }; }
    try {
      const embeddings = await createEmbedder(env as EmbeddingEnv)(rules.map((r) => r.content));
      const saved = await forTenant(connection(), tenant, (client) => replacePolicyDocument(client, tenant, { documentId, title }, rules, embeddings));
      return response(saved);
    } catch {
      return { isError: true, content: [{ type: "text" as const, text: "The policy document could not be saved. Try again later." }] };
    }
  });

  return server;
}

export const handler = createMcpHandler(createServer);
// Reuse only the stateless Better Auth/route wrapper per isolate to stay within Worker CPU limits;
// tenant membership, roles, routes and sessions are still verified from D1/Postgres on every request.
let cachedApp: { baseURL: string; secret: string; fetch: (request: Request) => Promise<Response> } | null = null;
export default {
  async fetch(request, bindings) {
    if (bindings.AUTH_READY !== "true" || !bindings.BETTER_AUTH_SECRET || bindings.BETTER_AUTH_SECRET.length < 32) {
      return new Response("Step 09 setup is incomplete", { status: 503 });
    }
    if (!cachedApp || cachedApp.baseURL !== bindings.AUTH_BASE_URL || cachedApp.secret !== bindings.BETTER_AUTH_SECRET) {
      cachedApp = {
        baseURL: bindings.AUTH_BASE_URL,
        secret: bindings.BETTER_AUTH_SECRET,
        fetch: createCandidateApp(bindings.AUTH_DB, bindings.AUTH_BASE_URL, bindings.BETTER_AUTH_SECRET, bindings.AUTH_RATE_LIMIT,
          (tenant) => resolveTenantRoute(env as TenantBindings, tenant)),
      };
    }
    return cachedApp.fetch(request);
  },
} satisfies ExportedHandler<Env>;
