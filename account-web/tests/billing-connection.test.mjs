import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createNeonPool, validateBillingDatabaseUrl, validateNeonUrl } from "../lib/billing/connection.mjs";

const valid = "postgresql://synthetic:synthetic@ep-synthetic-pooler.eu-west-2.aws.neon.tech/neondb?sslmode=require";

test("Neon URL validation requires TLS, credentials and correct provider without exposing input", () => {
  assert.equal(validateNeonUrl(valid), valid);
  for (const url of [
    undefined, "", "malformed", "postgresql://synthetic:synthetic@localhost/db?sslmode=require",
    valid.replace("?sslmode=require", ""), valid.replace("synthetic:synthetic@", ""),
    valid.replace("sslmode=require", "sslmode=disable"), valid.replace("neon.tech", "neon.tech.evil.test"),
  ]) {
    assert.throws(() => validateNeonUrl(url), (error) => {
      assert.ok(!error.message.includes("synthetic"));
      return true;
    });
  }
  assert.throws(() => validateNeonUrl(valid, { unpooled: true }));
  assert.equal(validateNeonUrl(valid.replace("-pooler.", "."), { unpooled: true }), valid.replace("-pooler.", "."));
});

test("request scoped Neon pool is lazy and can be closed without connecting", async () => {
  const pool = createNeonPool(valid);
  assert.ok(!(pool instanceof pg.Pool), "Neon URLs must keep the Neon driver");
  assert.equal(pool.totalCount, 0);
  await pool.end();
  assert.throws(() => createNeonPool(undefined));
});

const privateUrl = "postgresql://synthetic:synthetic@saiph-account-db:5432/saiph?sslmode=disable";

test("a self-hosted Postgres is accepted only on a private single-label host with explicit sslmode=disable", () => {
  assert.deepEqual(validateBillingDatabaseUrl(privateUrl), { connectionString: privateUrl, kind: "private" });
  assert.equal(validateNeonUrl(privateUrl), privateUrl);
  assert.equal(validateBillingDatabaseUrl(privateUrl, { unpooled: true }).kind, "private");
  assert.equal(validateBillingDatabaseUrl(valid).kind, "neon");
  for (const url of [
    privateUrl.replace("?sslmode=disable", ""),
    privateUrl.replace("sslmode=disable", "sslmode=require"),
    privateUrl.replace("saiph-account-db", "db.example.com"),
    privateUrl.replace("saiph-account-db", "10.0.0.5"),
    privateUrl.replace("saiph-account-db", "[::1]"),
    privateUrl.replace("synthetic:synthetic@", ""),
    privateUrl.replace("synthetic:synthetic@", "synthetic@"),
    privateUrl.replace("/saiph?", "/?"),
    privateUrl.replace("postgresql:", "http:"),
    valid.replace("sslmode=require", "sslmode=disable"),
    // node-postgres would let these query parameters redirect or reconfigure the connection.
    `${privateUrl}&host=db.example.com`,
    `${privateUrl}&hostaddr=203.0.113.7`,
    `${privateUrl}&port=6543`,
    `${privateUrl}&host=/var/run/postgresql`,
    `${privateUrl}&user=other`,
    `${privateUrl}&password=other`,
    `${privateUrl}&sslrootcert=/etc/passwd`,
    `${privateUrl}&options=-c%20search_path%3Devil`,
    `${privateUrl}&sslmode=disable`,
    privateUrl.replace("?sslmode=disable", "?host=db.example.com&sslmode=disable"),
  ]) {
    assert.throws(() => validateBillingDatabaseUrl(url), (error) => {
      assert.ok(!error.message.includes("synthetic"));
      return true;
    });
  }
});

test("private-network pool uses node-postgres lazily and closes without connecting", async () => {
  const pool = createNeonPool(privateUrl);
  assert.ok(pool instanceof pg.Pool);
  assert.equal(pool.totalCount, 0);
  await pool.end();
});
