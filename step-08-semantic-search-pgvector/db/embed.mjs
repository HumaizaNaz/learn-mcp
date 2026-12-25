import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [tier, orgId, policyFileArg] = process.argv.slice(2);
if (!["shared", "enterprise"].includes(tier) || !orgId || orgId === "demo-company") {
  throw new Error("Usage: npm run embed -- <shared|enterprise> <org-id> [policy-file]");
}

const connVar = tier === "shared" ? "DATABASE_URL" : "ENTERPRISE_DATABASE_URL";
const url = process.env[connVar];
if (!url) throw new Error(`Set ${connVar} to the Step 08 direct owner connection.`);

const defaultFile = tier === "shared"
  ? join(root, "evals", "policies", "company-a-sales-policy.txt")
  : join(root, "evals", "policies", "company-b-sales-policy.txt");
const policyFile = policyFileArg ?? defaultFile;
const title = tier === "shared" ? "Shared Tier Sales Policy" : "Enterprise Tier Sales Policy";

const text = await readFile(policyFile, "utf8");
const rules = text.replace(/\r\n/g, "\n").split("\n")
  .map((line, i) => ({ line: i + 1, content: line.trim() }))
  .filter((r) => r.content.length > 0);
if (!rules.length) throw new Error("Policy file has no rules");

// Product descriptions keyed by order/name heuristics so semantic product search has rich descriptions.
const productDescriptions = [
  "Insulated cold-chain shipping box with gel packs for keeping vaccines and biologics between 2C and 8C (SKU-CLD-01).",
  "Digital temperature logger tag rated for 72-hour continuous cold storage monitoring (PO-TAG-72H).",
  "Heavy-duty 50-unit corrugated medical shipping carton for bulk warehouse dispatch (BOX-MED-50).",
  "Sealed sterile distribution pack for ambient retail shelf goods and wholesale orders.",
  "Reusable thermal pallet blanket designed for long-haul refrigerated freight protection.",
];

async function embedBatch(texts) {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !token) {
    throw new Error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to embed with @cf/baai/bge-m3.");
  }
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/baai/bge-m3`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text: texts }),
  });
  if (!res.ok) throw new Error(`Workers AI embedding request failed: HTTP ${res.status}`);
  const body = await res.json();
  const vectors = body?.result?.data;
  if (!Array.isArray(vectors) || vectors.length !== texts.length) throw new Error("Unexpected Workers AI response");
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== 1024 || v.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
      throw new Error("Invalid embedding dimensions or values");
    }
  }
  return vectors;
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const rulesEmbeddings = await embedBatch(rules.map((r) => r.content));
  const products = (await client.query(
    "SELECT product_id, name FROM public.products WHERE org_id = $1 ORDER BY product_id",
    [orgId],
  )).rows;
  const descTexts = products.map((p, idx) => `${p.name}: ${productDescriptions[idx % productDescriptions.length]}`);
  const descEmbeddings = descTexts.length ? await embedBatch(descTexts) : [];

  await client.query("BEGIN");
  await client.query(
    `INSERT INTO public.policy_documents (org_id, document_id, title, updated_at)
     VALUES ($1, 'sales-policy', $2, now())
     ON CONFLICT (org_id, document_id)
     DO UPDATE SET title = EXCLUDED.title, updated_at = now()`,
    [orgId, title],
  );
  await client.query("DELETE FROM public.policy_passages WHERE org_id = $1 AND document_id = 'sales-policy'", [orgId]);
  for (let i = 0; i < rules.length; i++) {
    await client.query(
      "INSERT INTO public.policy_passages (org_id, document_id, line, content, embedding) VALUES ($1, 'sales-policy', $2, $3, $4::vector)",
      [orgId, rules[i].line, rules[i].content, `[${rulesEmbeddings[i].join(",")}]`],
    );
  }
  for (let i = 0; i < products.length; i++) {
    await client.query(
      "UPDATE public.products SET description = $3, description_embedding = $4::vector WHERE org_id = $1 AND product_id = $2",
      [orgId, products[i].product_id, descTexts[i], `[${descEmbeddings[i].join(",")}]`],
    );
  }
  await client.query("COMMIT");
  console.log(`PASS: embedded ${rules.length} policy rules and ${products.length} product descriptions for ${tier} org ${orgId}`);
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  throw err;
} finally {
  await client.end();
}
