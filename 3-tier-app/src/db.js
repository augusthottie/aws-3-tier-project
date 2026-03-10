const { Pool } = require("pg");

const pool = new Pool({
  host: process.env.DB_HOST || "localhost",
  port: parseInt(process.env.DB_PORT || "5432"),
  database: process.env.DB_NAME || "appdb",
  user: process.env.DB_USER || "appuser",
  password: process.env.DB_PASSWORD || "password",
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  ssl: {
    rejectUnauthorized: false,
  },
});

async function initDatabase() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS items (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log("Database initialized — items table ready");
  } finally {
    client.release();
  }
}

async function healthCheck() {
  const client = await pool.connect();
  try {
    const result = await client.query("SELECT NOW() as time");
    return { connected: true, time: result.rows[0].time };
  } catch (error) {
    return { connected: false, error: error.message };
  } finally {
    client.release();
  }
}

module.exports = { pool, initDatabase, healthCheck };
