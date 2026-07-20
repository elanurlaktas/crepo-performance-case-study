const { neon } = require("@neondatabase/serverless");
require("dotenv").config({ path: ".env.local" });
const sql = neon(process.env.DATABASE_URL);

async function main() {
  const action = process.argv[2] || "create";
  if (action === "create") {
    await sql`CREATE INDEX IF NOT EXISTS appointments_status_created_at_idx ON appointments (status, created_at)`;
    await sql`CREATE INDEX IF NOT EXISTS appointments_created_at_idx ON appointments (created_at)`;
    await sql`CREATE INDEX IF NOT EXISTS tire_hotel_requests_status_idx ON tire_hotel_requests (status)`;
    // tires_created_at_idx was added after this benchmark to support cursor pagination
    // on the public tire catalog. It is not reflected in the query plans in this repo.
    console.log("Indexler olusturuldu");
  } else {
    await sql`DROP INDEX IF EXISTS appointments_status_created_at_idx`;
    await sql`DROP INDEX IF EXISTS appointments_created_at_idx`;
    await sql`DROP INDEX IF EXISTS tire_hotel_requests_status_idx`;
    console.log("Indexler kaldirildi");
  }
  const r = await sql`SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexname LIKE '%idx%'`;
  console.log("Mevcut indexler:", r.length ? r.map(x => x.indexname).join(", ") : "YOK");
}
main().catch(e => { console.error(e.message); process.exit(1); });
