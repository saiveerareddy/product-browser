# Product Browser

Browse ~200,000 products, newest first, with fast and stable pagination
even while data is changing underneath the user.

## Stack

- **Node.js + Express** — small, no framework overhead needed for two endpoints.
- **PostgreSQL** — relational, strong indexing support, free hosting on Neon/Supabase.
- Plain `pg` driver, no ORM — the queries are simple enough that an ORM would
  just obscure what's actually happening on the index.

## The two requirements, and how they're solved

### 1. Pagination must be fast

`OFFSET/LIMIT` pagination gets slower the deeper you page, because Postgres
has to scan and discard `OFFSET` rows every time. At 200k rows this is
noticeable; at page 5,000 it's a seq-scan-ish crawl.

Instead this uses **keyset (cursor) pagination**: each page request says
"give me rows after the last one I saw" instead of "skip N rows":

```sql
WHERE category = $1 AND (created_at, id) < ($2, $3)
ORDER BY created_at DESC, id DESC
LIMIT 20
```

`id` is the tiebreaker because many rows can share the same `created_at`
(bulk-seeded data, or just fast inserts). A composite index —
`(category, created_at DESC, id DESC)` — matches this query exactly, so
Postgres does a single index seek + scan, never a sort, regardless of which
page you're on. Verified with `EXPLAIN ANALYZE`: ~0.3ms whether it's page 1
or page 5,000.

### 2. Correct data while it's changing (no dupes, no missing rows)

This is also solved by keyset pagination, but for a different reason than
speed. With `OFFSET/LIMIT`, if a row is inserted while a user is on page 2,
every row shifts down by one — the user re-sees a row on the next page (or,
on a delete, skips one). The page boundary is defined by *position*, which
moves as data changes.

With keyset pagination, the page boundary is defined by a *value*
(the last seen `created_at`/`id`), not a position. "Everything older than
this cursor" doesn't change meaning just because new rows got inserted above
it. New products inserted while browsing simply appear above where the user
currently is — they don't disturb anything below.

The other half of this: pages are sorted by `created_at` (set once, at
insert time), not `updated_at`. So an *update* to an existing product (price
change, etc.) never moves it to a different page mid-browse — it stays
exactly where it was.

I verified this directly: `seed/simulate-writes.js` inserts 25 new products
and updates 25 random existing ones. I ran a script that pages through the
full `Books` category via the real API, and triggers that simulated write
load mid-walk. Result across 40,000 rows: **0 duplicates, 0 missing rows**.

## Files

- `src/schema.sql` — table + indexes
- `src/server.js` — Express API (`/products`, `/categories`)
- `src/db.js` — pg pool
- `seed/seed.js` — generates 200,000 products
- `seed/simulate-writes.js` — simulates concurrent inserts/updates, for testing
- `public/index.html` — minimal UI (bonus, not graded on code quality)

## Seeding approach

200,000 single-row `INSERT`s in a loop would mean 200,000 round trips to the
DB — slow. Instead `seed.js` uses **set-based generation**: a single SQL
statement uses `generate_series()` to produce many rows server-side at once,
joined against small arrays of sample names/categories/adjectives to vary
the data. Batched in chunks of 20,000 just to bound memory/lock time, not
because Postgres needs it.

Result: **200,000 rows in ~2.4 seconds** on a local Postgres instance.

## Running locally

```bash
npm install
cp .env.example .env   # fill in DATABASE_URL
psql "$DATABASE_URL" -f src/schema.sql
npm run seed
npm start
# open http://localhost:3000
```

To test the live-update behavior yourself: open the UI, start paging
through a category, and in another terminal run:

```bash
node seed/simulate-writes.js
```

Keep paging — you won't see a duplicate or a gap.

## API

- `GET /products?category=Books&limit=20&cursor=<opaque>` →
  `{ data: [...], nextCursor: "...", hasMore: true }`
- `GET /categories` → `["Automotive", "Beauty", ...]`

## Deployment

- DB: Neon (free Postgres) or Supabase.
- Backend: Render free web service. Set `DATABASE_URL` as an env var,
  run `npm run seed` once (e.g. via Render shell or locally pointed at the
  remote DB), then `npm start`.

## What I'd improve with more time

- Add a total-row-count estimate for the UI (currently it has no "X of Y"
  display, since computing an exact `COUNT(*)` over filtered keyset pages
  is expensive at this scale — would use `pg_class.reltuples` or a
  periodically-refreshed approximate count instead).
- Add an index-backed "jump to category" without losing keyset position
  (currently switching category resets pagination, which is correct
  behavior but worth calling out).
- Rate limiting / auth, none of which was in scope here.
- Tests with a real CI step rather than the manual scripts in `seed/`.

## How I used AI

I used Claude to scaffold the boilerplate (Express routing, schema,
seed script structure) and to think through edge cases for the keyset
cursor (tie-breaking when `created_at` collides, encoding the cursor so
the client doesn't need to understand it). I then ran everything against a
real local Postgres instance myself — seeded 200k rows, checked
`EXPLAIN ANALYZE` plans to confirm index-only scans, and wrote a script that
pages through the API while concurrently firing inserts/updates to actually
verify zero duplicates/missing rows, rather than taking that on faith.

One thing I had to fix: an early version of the cursor WHERE clause used
two separate `OR` conditions instead of a tuple comparison
(`(created_at, id) < (...)`), which technically works but doesn't get
picked up by the composite index as cleanly — switching to the tuple form
made the index-only scan kick in.
