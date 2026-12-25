# Step 05: Relational databases

Live MCP URL: https://learn-mcp-step-05.humaiza-mcp.workers.dev/mcp

This Worker uses Neon Postgres for sales and a separate Cloudflare D1 database for authentication. Step 05 users sign up independently of Step 04. The notes tools have been replaced by read-only sales tools.

Earlier setup notes record separate `step-05` and `step-05-dev` Neon branches, four migrations on each, and fictional sales copied into the test company on each branch. The deployed Worker's actual Neon project and branch have not been independently verified. Claude and ChatGPT client conversations and screenshots are available.

## Normalization walkthrough

- **Flat spreadsheet:** customer facts and product facts repeat across orders. Month 9 deliberately gives Karachi Foods a conflicting city; an update to one row would not fix the others. Adding a product without an order or deleting the last order for a customer also illustrates insertion and deletion anomalies.
- **1NF:** split pipe-separated product groups so each order line contains one product, one quantity and one price. Customer and product details still repeat.
- **2NF:** move order-level and product-level facts to separate tables; order lines retain only facts that depend on the whole order/line key. Customer and category descriptions still depend on non-key values.
- **3NF:** move customers and categories into their own tables. Each primary and foreign key includes `org_id` so rows cannot point across companies. Import conflicts are resolved here by choosing the latest row as a demo; real conflicts require human review.
- **Historical price:** `order_items.unit_price` records the price at the time of the sale; changing a current catalog price must not rewrite past revenue.

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : places
  ORDERS ||--|{ ORDER_ITEMS : contains
  CATEGORIES ||--o{ PRODUCTS : groups
  PRODUCTS ||--o{ ORDER_ITEMS : sold_as
```

## Tools and verified results

- `describe_schema` explains the five sales tables and their keys.
- `answer_business_question` runs one of ten fixed, parameterized queries for the signed-in company; it does not accept arbitrary SQL.
- `compare_designs` compares monthly revenue and identifies inconsistent customer cities.
- `list_company_members` is available to company administrators.
- On Windows, `npm test` passed 10 tests in 5 files. A TypeScript check passed.
- On the Neon dev branch, all four migrations applied and a repeat run reported them already applied. The sample contained 12 orders.
- In the local and live MCP Inspector, monthly revenue was returned for all 12 months of 2025. `compare_designs` reported matching revenue and identified Karachi Foods with both Hyderabad and Karachi in the original data.
- The live Worker uses a separate `step05-auth` D1 database. Both local and remote D1 authentication migrations were applied.
- The supplied Claude and ChatGPT conversations show schema explanations and all 12 monthly revenue figures. Their calculated annual total is 2,640.00; Claude corrected an initial arithmetic error. No currency was specified. Claude also reported monthly order counts and a comparison of the flat and normalized designs. Screenshots are saved as `claude.png` and `chatgpt.png`.

The sample has two fictional customers and 12 orders. These numbers are specific to this project. Sales queries are scoped by company ID in application SQL; database row-level security is not established by these checks. Database connection strings and authentication secrets must never be committed.

## Remaining work

- Independently verify which Neon project and branch the deployed Worker uses, without exposing its database credential.
- Review and complete the submission checklist, including pushing the code and screenshots to the fork and tagging the completed step.
- Practice explaining the normal forms, table relationships, historical sale price, and company isolation in your own words.
