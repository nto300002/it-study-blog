import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const isRemote = args.includes("--remote");
const usernameArg = args.find((a) => a.startsWith("--username="));
const passwordArg = args.find((a) => a.startsWith("--password="));

const username = usernameArg ? usernameArg.split("=").slice(1).join("=") : process.env.ADMIN_USERNAME || "admin";
const password = passwordArg ? passwordArg.split("=").slice(1).join("=") : process.env.ADMIN_PASSWORD;

if (!password || password.length < 8) {
  console.error("Usage: node scripts/seed-admin.mjs --username=admin --password=<8+ chars> [--remote]");
  console.error("Or set ADMIN_USERNAME / ADMIN_PASSWORD environment variables.");
  process.exit(1);
}

const salt = crypto.randomBytes(16);
const derived = crypto.pbkdf2Sync(password, salt, 100000, 32, "sha256");
const passwordHash = `pbkdf2_sha256$100000$${salt.toString("hex")}$${derived.toString("hex")}`;
const id = crypto.randomUUID();

const escapeSql = (val) => val.replace(/'/g, "''");
const sql = `
INSERT INTO users (id, username, password_hash, created_at, updated_at)
VALUES ('${escapeSql(id)}', '${escapeSql(username)}', '${escapeSql(passwordHash)}', datetime('now'), datetime('now'))
ON CONFLICT(username) DO UPDATE SET
  password_hash = excluded.password_hash,
  updated_at = datetime('now');
`.trim();

const targetFlag = isRemote ? "--remote" : "--local";
console.log(`Seeding admin user '${username}' into tech-study-blog-db (${targetFlag})...`);

execFileSync("npx", ["wrangler", "d1", "execute", "tech-study-blog-db", targetFlag, "--command", sql], {
  stdio: "inherit",
});

console.log(`Done! Admin user '${username}' is ready.`);
