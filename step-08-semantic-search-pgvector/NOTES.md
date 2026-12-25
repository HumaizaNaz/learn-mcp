Live `/mcp` URL: https://learn-mcp-step-08.humaiza-mcp.workers.dev/mcp

# Step 08: Semantic search with pgvector

This step extends the Step 07 multi-tenant Stockroom MCP server with company-scoped search by meaning inside Neon Postgres using `pgvector` (`0.8.7`) and Workers AI (`@cf/baai/bge-m3`, 1,024 dimensions). Step 07 resources remain untouched.

## Isolated infrastructure

- **Worker:** `learn-mcp-step-08` (version `d4f2cee9-27f0-491a-9a72-15e27813d867`), preserving the Step 07 per-isolate stateless Better Auth wrapper CPU fix. `GET /.well-known/oauth-protected-resource/mcp` returns `200 OK`.
- **Bindings:** `AI` (Workers AI), `AUTH_DB` (`step08-auth`, `2b19e9df-445e-4a97-b185-2390eaa9aeb3`, both D1 auth migrations applied), `COMPANY_SETTINGS` KV (`596c0966a9214b178e97f3f898e6792b`), `HYPERDRIVE` (`0b578289f4184144a137935e527fd5c8`), `HYPERDRIVE_ENTERPRISE` (`9ade04931b1a468282d3950ed7729178`), both with query caching disabled and `sslmode: verify-full`.
- **Neon branches:** Shared `step-08` (`br-hidden-cake-aqf3kgd1`, branched from `step-07`) and enterprise `step-08` (`br-polished-hat-bl1tawjg`, branched from `main`). Both have `0009_pgvector_policies.sql` applied, `pgvector 0.8.7`, HNSW cosine indexes, and forced row-level security (`USING` + `WITH CHECK`) on `policy_documents` and `policy_passages`.

## Tools added

- `search_sales_policy` (read-only): embeds the question with `@cf/baai/bge-m3`, queries `public.policy_passages` inside `forTenant()` with cosine distance `<=>`, returns up to 3 passages with `documentId`, `title`, `line`, `content`, and `similarity`, or `abstained: true` with no passages when nothing reaches threshold **`0.50`**.
- `find_products` (read-only): searches `public.products.description_embedding` by meaning for the signed-in company only.
- `add_policy_document` (admin-only): validates size limits (max 20,000 chars / 100 lines / 1,000 chars per line), splits into one passage per non-empty rule with 1-based line numbers, embeds via the `AI` binding, and replaces the previous version in one `forTenant()` transaction. Members receive `Forbidden`.

Both query and passage embeddings must come from the same model (`@cf/baai/bge-m3`); `src/embed.ts` validates strictly 1,024 finite non-zero numbers. Unit tests and CI use a deterministic offline feature-hashing embedder (`USE_TEST_EMBEDDER=true`) and never mix test vectors with real model vectors.

## Verification and retrieval evaluation

### Local suite

- `npm run typecheck` passed (`AI: Ai` binding generated in `worker-configuration.d.ts`).
- `npm test` passed: local loopback PostgreSQL RLS checks (skipping only `0009` locally because Windows PostgreSQL 17 lacks `pgvector`; `0009` verified directly on both Neon branches) plus **20 Vitest files, 108 tests passed** (including `tests/retrieval.test.ts` covering dimension validation, rule splitting, citations, abstention, cross-tenant search isolation, member refusal, and transactional replacement).
- CI workflow added at [`.github/workflows/step-08-eval.yml`](../.github/workflows/step-08-eval.yml) running `npm run eval:retrieval` with `USE_TEST_EMBEDDER=true` and `tests/retrieval.test.ts`.

### Retrieval eval (`evals/retrieval.json`, 12 questions — 6 per company)

- **Real `@cf/baai/bge-m3` run:** `foundInTop3: 10/10` (every answerable question ranked #1), `abstentions: 2/2`.
  - Answerable similarity range: **`0.6556` – `0.7889`** (lowest: `a-returns-opened`).
  - Off-topic similarity range: **`0.2577` – `0.3796`** (highest: `a-abstain`).
  - **Chosen threshold: `0.50`** (sits in the `0.2760` gap between valid and off-topic questions).
- **Offline CI test embedder run:** `foundInTop3: 10/10`, `abstentions: 2/2` (threshold `0.25`, valid range `0.3838–0.6269`, off-topic `0.0258–0.0958`).
- **Product-code probes (hybrid search check with `bge-m3`):**
  - `SKU-CLD-01` → rank #1 (`0.6746`, next `0.4628`)
  - `PO-TAG-72H` → rank #1 (`0.6347`, next `0.3564`)
  - `BOX-MED-50` → rank #1 (`0.7083`, next `0.5480`)
  - Hybrid word+vector search is not added yet because pure semantic search scored `3/3` rank #1; revisit if the catalog grows with similar SKU prefixes.

### Live E2E and forced RLS verification (2026-12-25)

- **Fixtures:** Shared company `SRCiCliduR5T32MWV8xXrxL7IkV0SSM8` and enterprise company `8FU08LmKiBePW1lykbb65ggjr7wmNEuS`, both seeded, registered, and embedded with real `@cf/baai/bge-m3` via `npm run embed`.
- **Live MCP calls (Workers AI inside deployed Worker):**
  - Same question (`"Can I give a 15% discount to a new customer on their first order?"`) returned Company A's **10%** max rule (`sales-policy:L1`) for Company A and Company B's **20%** max rule (`sales-policy:L1`) for Company B.
  - Off-topic question (`"What is the office Wi-Fi password and parking schedule for staff?"`) returned `abstained: true`, `passages: []`.
  - `find_products` (`"something for keeping vaccines cold"`) returned the insulated cold-chain product (`SKU-CLD-01`).
  - Admin `add_policy_document` stored `warranty-note` (`passagesStored: 1`).
- **Direct Neon app-role RLS checks:**
  - Shared (`step07_shared_app`): unscoped `policy_passages` = `0`, own = `7`, foreign = `0`, cross-company `policy_documents` insert blocked (`42501`), table size `168 kB`, execution time `0.169 ms`.
  - Enterprise (`step07_enterprise_app`): unscoped `policy_passages` = `0`, own = `6`, foreign = `0`, cross-company insert blocked (`42501`), table size `152 kB`, execution time `0.160 ms`.

## `EXPLAIN ANALYZE` and cost estimate

- At 6–7 rows per database, Postgres **does not use the HNSW index**: it executes `Bitmap Index Scan on policy_passages_pkey` (filtering by `org_id` from RLS) → `Bitmap Heap Scan` → `Sort (quicksort, 25 kB)` → `Limit 3` in **`0.160–0.169 ms`**. HNSW becomes faster once tables grow into the thousands–tens of thousands of rows per tenant, trading a small amount of approximate recall for sub-linear latency.
- **Storage per 1,000 passages:** Each `vector(1024)` uses `1024 × 4 bytes = ~4 KB` (`~4 MB` raw vectors per 1,000 rows). With passage text, metadata, and HNSW index overhead, budget roughly **10–15 MB per 1,000 passages**.
- **Workers AI cost:** Embedding 1,000 short rules (~30–50 tokens each = ~40k tokens) with `@cf/baai/bge-m3` fits easily inside Cloudflare Workers AI's daily free allowance (10,000 neurons/day) and costs well under $0.01 even on paid usage.

## Live client checks

- **Claude (`claude.ai`, connector "Stockroom Step 08", 2026-12-25):** Ran all three read-only English checks against shared-tier `Personal company` (`SR87zKjF0g7lvfjmKxI9gWQwQ9738FVx`):
  - `search_sales_policy` (`"Can I give a 15% discount to a new customer on their first order?"`) → `abstained: false`, `threshold: 0.5`, top citation **`sales-policy`, line `1`, similarity `0.7511`** (10% max discount rule requiring sales manager approval above 10%).
  - `search_sales_policy` (`"What is the office Wi-Fi password and parking garage schedule for staff?"`) → **`abstained: true`**, `threshold: 0.5`, `passages: []` (clearly stated not covered).
  - `find_products` (`"something for keeping vaccines cold"`) → returned `SKU-CLD-01` (similarity `0.655`) and `PO-TAG-72H` (similarity `0.4765`). *(Note: demo catalog product names `Rice` and `Tea` were carried over from Step 05 seed data; cold-chain descriptions were added by `npm run embed`.)*
  - Saved as `claude.png` (cited policy answer + abstention) and `claude-2.png` (`find_products` results).
- **ChatGPT (`chatgpt.com`, connector "Stockroom Step 08", 2026-12-26):** Ran the exact same three read-only English checks against enterprise-tier `Personal company` (`cykIXlq72IpLSa3ZkxT9KAZkV3N7iqbx`):
  - `search_sales_policy` (`"Can I give a 15% discount to a new customer on their first order?"`) → `abstained: false`, `threshold: 0.5`, top citation **`sales-policy`, line `1`, similarity `0.7682`** (**Yes — up to 20% introductory discount** under the Enterprise Tier Sales Policy).
  - `search_sales_policy` (`"What is the office Wi-Fi password and parking garage schedule for staff?"`) → **`abstained: true`**, `threshold: 0.5`, `passages: []` (clearly stated not covered).
  - `find_products` (`"something for keeping vaccines cold"`) → returned `SKU-CLD-01` (similarity `0.6549`) and `PO-TAG-72H` (similarity `0.4764`).
  - Saved as `chatgpt.png` (cited 20% Enterprise policy + abstention) and `chatgpt-2.png` (`find_products` + final verification table).
- Together, `claude.png` (shared 10% rule) and `chatgpt.png` (enterprise 20% rule) demonstrate two distinct companies on two separate Neon databases each receiving their own cited policy rule, plus matching abstentions and product discovery by meaning.

## Project defence

- Video link: https://youtu.be/IDYJzccNzfk

## Submission remaining

- Review changes in GitHub Desktop (exclude `.dev.vars.deploy` and secrets), commit, tag **`step-08-done`**, push to your fork, and update the submission form (`https://forms.gle/u1m8F7UjDJxk3J9M6`).
