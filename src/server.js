// src/server.js
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const pool = require('./db');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(require('path').join(__dirname, '..', 'public')));

const PAGE_SIZE_DEFAULT = 20;
const PAGE_SIZE_MAX = 100;

// --- cursor helpers --------------------------------------------------------
// The cursor encodes the last row's (created_at, id) the client has seen.
// We base64 it so it's an opaque token from the client's point of view --
// they just pass back whatever we gave them, they don't need to understand it.

function encodeCursor(row) {
  if (!row) return null;
  const payload = JSON.stringify({ createdAt: row.created_at, id: row.id });
  return Buffer.from(payload, 'utf8').toString('base64');
}

function decodeCursor(cursor) {
  try {
    const payload = JSON.parse(Buffer.from(cursor, 'base64').toString('utf8'));
    if (!payload.createdAt || !payload.id) return null;
    return payload;
  } catch {
    return null;
  }
}

// --- routes ----------------------------------------------------------------

/**
 * GET /products?category=Books&limit=20&cursor=<opaque>
 *
 * Pagination strategy: KEYSET (cursor-based), NOT OFFSET/LIMIT.
 *
 * Why this matters for correctness:
 * With OFFSET/LIMIT, "page 2" means "skip N rows, take the next 20" -- but
 * which rows fall in that range depends entirely on how many rows exist
 * *right now*. If someone inserts a new product while a user is browsing
 * page 2, every row shifts down by one. The user will see one row twice
 * (it appears on both page 1 and page 2) or, on a delete, skip one entirely.
 *
 * Keyset pagination instead says "give me everything after the last item
 * I actually saw" using its sort key, e.g.:
 *   WHERE (created_at, id) < (last_seen_created_at, last_seen_id)
 *   ORDER BY created_at DESC, id DESC
 *   LIMIT 20
 * This result is independent of how many rows exist before that point.
 * New inserts at the top, or updates elsewhere, don't shift anyone's
 * position -- so no duplicates, no skipped rows.
 *
 * We also deliberately sort by created_at (immutable at insert time), not
 * updated_at. If an existing product is edited while the user browses,
 * its position in the "newest first" feed doesn't change underneath them.
 *
 * Performance: the WHERE + ORDER BY here is fully covered by the composite
 * index (category, created_at DESC, id DESC), so even page 5,000 is just as
 * fast as page 1 -- Postgres seeks directly to the right spot in the index
 * rather than scanning/skipping rows like OFFSET would.
 */
app.get('/products', async (req, res) => {
  try {
    const limit = Math.min(
      parseInt(req.query.limit, 10) || PAGE_SIZE_DEFAULT,
      PAGE_SIZE_MAX
    );
    const category = req.query.category && req.query.category !== 'all'
      ? req.query.category
      : null;
    const cursor = req.query.cursor ? decodeCursor(req.query.cursor) : null;

    const minPrice = req.query.min_price ? parseFloat(req.query.min_price) : null;
    const maxPrice = req.query.max_price ? parseFloat(req.query.max_price) : null;

    if (req.query.cursor && !cursor) {
      return res.status(400).json({ error: 'Invalid cursor' });
    }

    const params = [];
    const where = [];

    if (category) {
      params.push(category);
      where.push(`category = $${params.length}`);
    }

    if (cursor) {
      params.push(cursor.createdAt);
      params.push(cursor.id);
      where.push(`(created_at, id) < ($${params.length - 1}, $${params.length})`);
    }

    if (minPrice !== null && !isNaN(minPrice)) {
      params.push(minPrice);
      where.push(`price >= $${params.length}`);
    }

    if (maxPrice !== null && !isNaN(maxPrice)) {
      params.push(maxPrice);
      where.push(`price <= $${params.length}`);
    }

    params.push(limit);
    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const { rows } = await pool.query(
      `
      SELECT id, name, category, price, created_at, updated_at
      FROM products
      ${whereClause}
      ORDER BY created_at DESC, id DESC
      LIMIT $${params.length}
      `,
      params
    );

    const lastRow = rows[rows.length - 1];
    const nextCursor = rows.length === limit ? encodeCursor(lastRow) : null;

    res.json({
      data: rows,
      nextCursor,
      hasMore: Boolean(nextCursor),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /categories -- distinct list for the filter dropdown
app.get('/categories', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT category FROM products ORDER BY category`
    );
    res.json(rows.map((r) => r.category));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/health', (_req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Listening on port ${PORT}`));
