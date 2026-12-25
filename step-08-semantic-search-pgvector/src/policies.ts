import type { Client } from "pg";
import type { TenantContext } from "./tenant";
import { toPgVector } from "./embed";

export const MAX_POLICY_CHARS = 20_000;
export const MAX_POLICY_LINES = 100;
export const MAX_RULE_CHARS = 1_000;
export const POLICY_SIMILARITY_THRESHOLD = 0.5;
export const PRODUCT_SIMILARITY_THRESHOLD = 0.30;

export type PolicyRule = { line: number; content: string };

/** Split a policy document into one passage per non-empty rule while preserving 1-based line numbers. */
export function splitPolicyRules(text: string): PolicyRule[] {
  if (typeof text !== "string" || text.length === 0) throw new Error("Policy document content is required");
  if (text.length > MAX_POLICY_CHARS) throw new Error(`Policy document exceeds ${MAX_POLICY_CHARS} characters`);
  const rawLines = text.replace(/\r\n/g, "\n").split("\n");
  if (rawLines.length > MAX_POLICY_LINES) throw new Error(`Policy document exceeds ${MAX_POLICY_LINES} lines`);
  const rules: PolicyRule[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const content = rawLines[i].trim();
    if (!content) continue;
    if (content.length > MAX_RULE_CHARS) throw new Error(`Line ${i + 1} exceeds ${MAX_RULE_CHARS} characters`);
    rules.push({ line: i + 1, content });
  }
  if (!rules.length) throw new Error("Policy document must contain at least one rule");
  return rules;
}

export type PolicyMatch = {
  documentId: string;
  title: string;
  line: number;
  content: string;
  similarity: number;
};

export type PolicySearchResult =
  | { abstained: true; threshold: number; passages: []; message: string }
  | { abstained: false; threshold: number; passages: PolicyMatch[]; citationNote: string };

export async function searchSalesPolicy(
  client: Client,
  orgId: string,
  queryEmbedding: number[],
  options: { limit?: number; threshold?: number } = {},
): Promise<PolicySearchResult> {
  const limit = options.limit ?? 3;
  const threshold = options.threshold ?? POLICY_SIMILARITY_THRESHOLD;
  const vectorLiteral = toPgVector(queryEmbedding);
  const { rows } = await client.query<{
    document_id: string;
    title: string;
    line: number;
    content: string;
    similarity: number;
  }>(
    `SELECT p.document_id, d.title, p.line, p.content,
            (1 - (p.embedding <=> $2::vector))::double precision AS similarity
     FROM public.policy_passages p
     JOIN public.policy_documents d
       ON d.org_id = p.org_id AND d.document_id = p.document_id
     WHERE p.org_id = $1
     ORDER BY p.embedding <=> $2::vector ASC, p.document_id ASC, p.line ASC
     LIMIT $3`,
    [orgId, vectorLiteral, limit],
  );
  const kept = rows
    .filter((row) => typeof row.similarity === "number" && row.similarity >= threshold)
    .map((row) => ({
      documentId: row.document_id,
      title: row.title,
      line: row.line,
      content: row.content,
      similarity: Number(row.similarity.toFixed(4)),
    }));
  if (!kept.length) {
    return {
      abstained: true,
      threshold,
      passages: [],
      message: "The company's sales policies do not cover this question. Tell the user clearly that this is not covered and to check with their manager.",
    };
  }
  return {
    abstained: false,
    threshold,
    passages: kept,
    citationNote: "Cite the exact documentId and line number for every policy rule you rely on.",
  };
}

export type ProductMatch = {
  productId: number;
  name: string;
  description: string | null;
  catalogPrice: string;
  similarity: number;
};

export async function findProductsByMeaning(
  client: Client,
  orgId: string,
  queryEmbedding: number[],
  options: { limit?: number; threshold?: number } = {},
): Promise<{ products: ProductMatch[]; abstained: boolean; threshold: number }> {
  const limit = options.limit ?? 5;
  const threshold = options.threshold ?? PRODUCT_SIMILARITY_THRESHOLD;
  const vectorLiteral = toPgVector(queryEmbedding);
  const { rows } = await client.query<{
    product_id: number;
    name: string;
    description: string | null;
    catalog_price: string;
    similarity: number;
  }>(
    `SELECT p.product_id, p.name, p.description, p.catalog_price::text,
            (1 - (p.description_embedding <=> $2::vector))::double precision AS similarity
     FROM public.products p
     WHERE p.org_id = $1 AND p.description_embedding IS NOT NULL
     ORDER BY p.description_embedding <=> $2::vector ASC, p.product_id ASC
     LIMIT $3`,
    [orgId, vectorLiteral, limit],
  );
  const products = rows
    .filter((row) => typeof row.similarity === "number" && row.similarity >= threshold)
    .map((row) => ({
      productId: row.product_id,
      name: row.name,
      description: row.description,
      catalogPrice: row.catalog_price,
      similarity: Number(row.similarity.toFixed(4)),
    }));
  return { products, abstained: products.length === 0, threshold };
}

export async function replacePolicyDocument(
  client: Client,
  tenant: TenantContext,
  doc: { documentId: string; title: string },
  rules: PolicyRule[],
  embeddings: number[][],
): Promise<{ documentId: string; title: string; passagesStored: number }> {
  if (rules.length !== embeddings.length) {
    throw new Error("Rules and embeddings count mismatch");
  }
  await client.query(
    `INSERT INTO public.policy_documents (org_id, document_id, title, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (org_id, document_id)
     DO UPDATE SET title = EXCLUDED.title, updated_at = now()`,
    [tenant.orgId, doc.documentId, doc.title],
  );
  await client.query(
    `DELETE FROM public.policy_passages WHERE org_id = $1 AND document_id = $2`,
    [tenant.orgId, doc.documentId],
  );
  for (let i = 0; i < rules.length; i++) {
    await client.query(
      `INSERT INTO public.policy_passages (org_id, document_id, line, content, embedding)
       VALUES ($1, $2, $3, $4, $5::vector)`,
      [tenant.orgId, doc.documentId, rules[i].line, rules[i].content, toPgVector(embeddings[i])],
    );
  }
  return { documentId: doc.documentId, title: doc.title, passagesStored: rules.length };
}
