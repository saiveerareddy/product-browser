// seed/simulate-writes.js
//
// Simulates "50 new products are added/updated while someone is browsing":
// run this in one terminal while you page through /products in another (or
// in the UI) to verify you never see a duplicate or miss a row.
//
// Usage: node seed/simulate-writes.js

require('dotenv').config();
const pool = require('../src/db');

const CATEGORIES = [
  'Electronics', 'Home & Kitchen', 'Books', 'Clothing', 'Toys',
  'Sports', 'Beauty', 'Automotive', 'Garden', 'Office Supplies',
];

async function run() {
  console.log('Inserting 25 new products...');
  await pool.query(
    `
    INSERT INTO products (name, category, price, created_at, updated_at)
    SELECT
      'New Arrival #' || gs,
      (ARRAY[${CATEGORIES.map((c) => `'${c}'`).join(',')}])[1 + floor(random() * ${CATEGORIES.length})::int],
      ROUND((random() * 490 + 9.99)::numeric, 2),
      now(),
      now()
    FROM generate_series(1, 25) AS gs
    `
  );

  console.log('Updating 25 random existing products (price + updated_at only)...');
  await pool.query(
    `
    UPDATE products
    SET price = ROUND((random() * 490 + 9.99)::numeric, 2),
        updated_at = now()
    WHERE id IN (
      SELECT id FROM products ORDER BY random() LIMIT 25
    )
    `
  );

  console.log('Done -- 25 inserts + 25 updates applied.');
  await pool.end();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
