import pg from "pg";
import { verifyMembership } from "./onboarding-membership.mjs";
import { copyDemo } from "./copy-demo.mjs";

const orgId = process.argv[2];
const userId = process.argv[3];
if (!process.env.DATABASE_URL || !orgId || !userId || process.argv.length !== 4 || orgId === "demo-company") {
  throw new Error("Set the verified direct owner DATABASE_URL and provide company and owner/admin user IDs.");
}
const url = new URL(process.env.DATABASE_URL);
if (url.hostname !== "ep-weathered-morning-aqr5d5oe.c-8.us-east-1.aws.neon.tech" || decodeURIComponent(url.username) !== "neondb_owner") throw new Error("Unexpected Step 06 owner endpoint");
verifyMembership(orgId, userId);
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  const identity = await client.query("SELECT current_user AS name, rolbypassrls FROM pg_roles WHERE rolname=current_user");
  if (identity.rows[0]?.name !== "neondb_owner" || !identity.rows[0].rolbypassrls) throw new Error("Unexpected migration owner");
  await copyDemo(client, orgId, () => verifyMembership(orgId, userId));
  console.log("Fictional demo data copied to the selected company.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Onboarding failed; no committed seed is expected. If commit outcome is uncertain, inspect before retrying.");
  process.exitCode = 1;
} finally {
  await client.end();
}
