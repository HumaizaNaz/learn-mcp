import pg from "pg";
import { verifyMembership } from "./onboarding-membership.mjs";
import { copyDemo } from "./copy-demo.mjs";

const [tier, orgId, userId, operation = "seed"] = process.argv.slice(2);
if (!["shared", "enterprise"].includes(tier) || !orgId || !userId || orgId === "demo-company" ||
    !["seed", "register"].includes(operation) || process.argv.length > 6) {
  throw new Error("Usage: npm run db:seed -- <shared|enterprise> <company-id> <owner-or-admin-id> [seed|register]");
}

function ownerClient(variable, host) {
  let url;
  try { url = new URL(process.env[variable]); }
  catch { throw new Error(`Set ${variable} to the Step 07 direct owner connection.`); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== host || decodeURIComponent(url.username) !== "neondb_owner" || url.pathname !== "/neondb" || url.searchParams.get("sslmode") !== "verify-full") {
    throw new Error(`Unexpected Step 07 owner endpoint in ${variable}`);
  }
  return new pg.Client({ connectionString: url.toString() });
}

async function withOwner(client, work) {
  try {
    await client.connect();
    const { rows: [identity] } = await client.query("SELECT current_user AS name, rolbypassrls FROM pg_roles WHERE rolname=current_user");
    if (identity?.name !== "neondb_owner" || !identity.rolbypassrls) throw new Error("Unexpected database owner");
    await work(client);
  } finally {
    await client.end();
  }
}

const sharedHost = "ep-shiny-forest-aqvgtpwq.c-8.us-east-1.aws.neon.tech";
const enterpriseHost = "ep-billowing-poetry-blh6ou7u.c-17.us-east-1.aws.neon.tech";
const verify = () => verifyMembership(orgId, userId);

try {
  verify();
  if (operation === "seed") {
    const client = tier === "shared" ? ownerClient("DATABASE_URL", sharedHost) : ownerClient("ENTERPRISE_DATABASE_URL", enterpriseHost);
    await withOwner(client, (db) => copyDemo(db, orgId, verify));
    console.log(`Fictional demo data copied to the ${tier} company.`);
  } else {
    const binding = tier === "shared" ? "HYPERDRIVE" : "HYPERDRIVE_ENTERPRISE";
    await withOwner(ownerClient("DATABASE_URL", sharedHost), async (db) => {
      verify();
      const result = await db.query(`INSERT INTO public.tenant_registry (org_id, tier, binding_name) VALUES ($1, $2, $3)
        ON CONFLICT (org_id) DO NOTHING RETURNING org_id`, [orgId, tier, binding]);
      if (!result.rowCount) {
        const { rows: [existing] } = await db.query("SELECT tier, binding_name, enabled FROM public.tenant_registry WHERE org_id = $1", [orgId]);
        if (existing?.tier !== tier || existing.binding_name !== binding || !existing.enabled) throw new Error("A different or disabled route already exists");
      }
    });
    console.log(`Company routing is registered for the ${tier} tier.`);
  }
} catch {
  console.error(`Step 07 ${operation} failed. Check current owner/admin membership, the matching database owner connection, and any existing company data or route.`);
  process.exitCode = 1;
}
