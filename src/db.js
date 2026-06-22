// src/db.js
require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes('sslmode=require') || process.env.PGSSL === 'true'
    ? { rejectUnauthorized: false }
    : false,
  max: 10,
});

module.exports = pool;
