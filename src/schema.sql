-- schema.sql
-- Run this once against your Postgres database before seeding.

CREATE TABLE IF NOT EXISTS products (
    id          BIGSERIAL PRIMARY KEY,
    name        TEXT NOT NULL,
    category    TEXT NOT NULL,
    price       NUMERIC(10, 2) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Why these indexes:
-- We always sort by (created_at DESC, id DESC) -- id breaks ties when two rows
-- share the same created_at (very likely with bulk-seeded/bulk-updated data).
-- A composite index matching the ORDER BY + filter lets Postgres satisfy
-- "WHERE category = X ORDER BY created_at DESC, id DESC LIMIT 20" with a
-- single index scan -- no sort step, no scanning rows we don't need.

CREATE INDEX IF NOT EXISTS idx_products_created_id
    ON products (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_products_category_created_id
    ON products (category, created_at DESC, id DESC);
