// seed/seed.js
//
// Generates 200,000 products FAST.
//
// The naive way to do this is a JS for-loop that runs one INSERT per row --
// that's ~200,000 round trips to the DB and takes many minutes.
//
// Instead we do it "set-based": a single SQL statement uses
// generate_series() to produce N rows server-side, and a CROSS JOIN against
// small arrays of sample names/categories to pick pseudo-random values.
// Postgres builds and inserts all rows in one pass. We still chunk it into
// batches (default 20k rows/statement) just to keep memory/lock time
// reasonable and show progress -- not because a single statement couldn't
// handle it.
//
// Total expected time: a few seconds, not minutes.

require('dotenv').config();
const { Pool } = require('pg');

const TOTAL_PRODUCTS = parseInt(process.env.SEED_TOTAL || '200000', 10);
const BATCH_SIZE = parseInt(process.env.SEED_BATCH || '20000', 10);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes('sslmode=require') || process.env.PGSSL === 'true'
    ? { rejectUnauthorized: false }
    : false,
});

const CATEGORIES = [
  'Electronics', 'Home & Kitchen', 'Books', 'Clothing', 'Toys',
  'Sports', 'Beauty', 'Automotive', 'Garden', 'Office Supplies',
];

const ADJECTIVES = [
  'Premium', 'Compact', 'Wireless', 'Eco-Friendly', 'Classic',
  'Heavy-Duty', 'Portable', 'Smart', 'Deluxe', 'Essential',
];

const NOUNS = [
  'Blender', 'Backpack', 'Notebook', 'Headphones', 'Lamp',
  'Chair', 'Bottle', 'Charger', 'Jacket', 'Speaker',
];

async function seed() {
  const client = await pool.connect();
  try {
    console.log(`Seeding ${TOTAL_PRODUCTS} products in batches of ${BATCH_SIZE}...`);
    const start = Date.now();

    // Stagger created_at across the past ~90 days so "newest first" pagination
    // has something realistic to sort through, while still leaving "now" free
    // for the live-update demo (new rows inserted later will sort to the top).
    for (let offset = 0; offset < TOTAL_PRODUCTS; offset += BATCH_SIZE) {
      const limit = Math.min(BATCH_SIZE, TOTAL_PRODUCTS - offset);

      await client.query(
        `
        INSERT INTO products (name, category, price, created_at, updated_at)
        SELECT
          (adjectives.adj || ' ' || nouns.noun || ' #' || gs)            AS name,
          categories.cat                                                  AS category,
          ROUND((random() * 490 + 9.99)::numeric, 2)                      AS price,
          now() - (random() * interval '90 days')                         AS created_at,
          now() - (random() * interval '90 days')                         AS updated_at
        FROM generate_series($1::int, $2::int) AS gs
        CROSS JOIN LATERAL (
          SELECT (ARRAY[${CATEGORIES.map((c) => `'${c}'`).join(',')}])[1 + floor(random() * ${CATEGORIES.length})::int] AS cat
        ) categories
        CROSS JOIN LATERAL (
          SELECT (ARRAY[${ADJECTIVES.map((a) => `'${a}'`).join(',')}])[1 + floor(random() * ${ADJECTIVES.length})::int] AS adj
        ) adjectives
        CROSS JOIN LATERAL (
          SELECT (ARRAY[${NOUNS.map((n) => `'${n}'`).join(',')}])[1 + floor(random() * ${NOUNS.length})::int] AS noun
        ) nouns
        `,
        [offset + 1, offset + limit]
      );

      console.log(`  inserted ${offset + limit} / ${TOTAL_PRODUCTS}`);
    }

    const seconds = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`Done. Seeded ${TOTAL_PRODUCTS} products in ${seconds}s.`);
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
