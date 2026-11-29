import { Pool as NeonPool } from "@neondatabase/serverless";
import pg from "pg";

/** A Postgres reachable only on the deployment's private Docker network: a single-label
 * service name such as `saiph-account-db` (no dots, so never a public DNS name or an IP).
 * Plain TCP is acceptable there because the traffic never leaves the host, so the URL must
 * say so explicitly with `sslmode=disable`. Every other host must be Neon over TLS.
 * @param {string} hostname
 */
function isPrivateServiceHost(hostname) {
  return /^[a-z][a-z0-9-]{0,62}$/.test(hostname);
}

/** node-postgres lets query parameters (host, hostaddr, port, user, password, ssl*, options)
 * override the URL's authority, which would defeat the private-host check above. A private
 * URL may therefore carry exactly one query parameter: `sslmode=disable`.
 * @param {URL} url
 */
function hasOnlySslmodeDisable(url) {
  const keys = [...url.searchParams.keys()];
  return keys.length === 1 && keys[0] === "sslmode" && url.searchParams.get("sslmode") === "disable";
}

/** Validate without echoing a connection string. Returns which driver the URL needs.
 * @param {unknown} value
 * @param {{unpooled?: boolean}} [options]
 * @returns {{connectionString: string, kind: "neon" | "private"}}
 */
export function validateBillingDatabaseUrl(value, { unpooled = false } = {}) {
  if (typeof value !== "string" || !value) throw new Error("Billing database is not configured");
  let url;
  try { url = new URL(value); } catch { throw new Error("Invalid billing database configuration"); }
  const sslmode = url.searchParams.get("sslmode") ?? "";
  const basic = ["postgres:", "postgresql:"].includes(url.protocol) &&
    !!url.username && !!url.password && !!url.pathname.slice(1);
  if (basic && url.hostname.endsWith(".neon.tech") &&
      ["require", "verify-ca", "verify-full"].includes(sslmode) &&
      !(unpooled && url.hostname.includes("-pooler."))) {
    return { connectionString: value, kind: "neon" };
  }
  if (basic && isPrivateServiceHost(url.hostname) && hasOnlySslmodeDisable(url)) {
    return { connectionString: value, kind: "private" };
  }
  throw new Error("Invalid billing database configuration");
}

/** Kept for callers and tests that only need the validated string.
 * @param {unknown} value
 * @param {{unpooled?: boolean}} [options]
 */
export function validateNeonUrl(value, options) {
  return validateBillingDatabaseUrl(value, options).connectionString;
}

/** Request-scoped pool; no connection or environment lookup during next build.
 * Neon URLs use the Neon driver; a private-network Postgres uses node-postgres,
 * which has the same Pool interface.
 * @param {unknown} connectionString
 * @param {{unpooled?: boolean}} [options]
 */
export function createNeonPool(connectionString, options) {
  const { connectionString: validated, kind } = validateBillingDatabaseUrl(connectionString, options);
  const Pool = kind === "neon" ? NeonPool : pg.Pool;
  const pool = new Pool({
    connectionString: validated,
    max: 2,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 1_000,
  });
  // Never emit a raw driver error: it may contain SQL, identifiers or credentials.
  pool.on("error", () => { console.error("Billing database connection interrupted"); });
  return pool;
}
