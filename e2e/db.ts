import "dotenv/config";
import pg from "pg";

/** Removes the deliveries and zones an e2e run created (events and logs cascade or are harmless). */
export async function cleanup() {
  const c = new pg.Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query(`delete from "Delivery" where "customerName" like 'E2E%'`);
    await c.query(`delete from "Zone" where name like 'E2E%'`);
  } finally {
    await c.end();
  }
}
