const express = require("express");
const { pool, healthCheck: dbHealth } = require("./db");
const { redis, healthCheck: redisHealth } = require("./cache");

const app = express();
app.use(express.json());

// =============================================================================
// Health Check — verifies DB + Redis connectivity
// =============================================================================

app.get("/health", async (req, res) => {
  const [db, cache] = await Promise.all([dbHealth(), redisHealth()]);

  const healthy = db.connected && cache.connected;

  res.status(healthy ? 200 : 503).json({
    status: healthy ? "healthy" : "degraded",
    version: process.env.npm_package_version || "1.0.0",
    timestamp: new Date().toISOString(),
    services: {
      database: db,
      cache: cache,
    },
  });
});

// =============================================================================
// App Info
// =============================================================================

app.get("/info", (req, res) => {
  res.json({
    app: "three-tier-api",
    version: process.env.npm_package_version || "1.0.0",
    environment: process.env.NODE_ENV || "development",
    runtime: "Bun",
    uptime: Math.floor(process.uptime()),
    memory: process.memoryUsage(),
  });
});

// =============================================================================
// GET /items — list all items (cached in Redis for 30s)
// =============================================================================

app.get("/items", async (req, res) => {
  try {
    const cached = await redis.get("items:all");
    if (cached) {
      return res.json({ source: "cache", items: JSON.parse(cached) });
    }

    const result = await pool.query(
      "SELECT * FROM items ORDER BY created_at DESC"
    );
    await redis.setex("items:all", 30, JSON.stringify(result.rows));

    res.json({ source: "database", items: result.rows });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =============================================================================
// GET /items/:id — get single item (cached)
// =============================================================================

app.get("/items/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const cached = await redis.get(`items:${id}`);
    if (cached) {
      return res.json({ source: "cache", item: JSON.parse(cached) });
    }

    const result = await pool.query("SELECT * FROM items WHERE id = $1", [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Item not found" });
    }

    await redis.setex(`items:${id}`, 60, JSON.stringify(result.rows[0]));
    res.json({ source: "database", item: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =============================================================================
// POST /items — create new item (invalidates cache)
// =============================================================================

app.post("/items", async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({ error: "Name is required" });
    }

    const result = await pool.query(
      "INSERT INTO items (name, description) VALUES ($1, $2) RETURNING *",
      [name, description || null]
    );

    await redis.del("items:all");

    res.status(201).json({ item: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =============================================================================
// PUT /items/:id — update item (invalidates cache)
// =============================================================================

app.put("/items/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    const result = await pool.query(
      "UPDATE items SET name = COALESCE($1, name), description = COALESCE($2, description), updated_at = NOW() WHERE id = $3 RETURNING *",
      [name, description, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Item not found" });
    }

    await redis.del(`items:${id}`);
    await redis.del("items:all");

    res.json({ item: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =============================================================================
// DELETE /items/:id — delete item (invalidates cache)
// =============================================================================

app.delete("/items/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      "DELETE FROM items WHERE id = $1 RETURNING *",
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Item not found" });
    }

    await redis.del(`items:${id}`);
    await redis.del("items:all");

    res.json({ deleted: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =============================================================================
// GET /stats — cache statistics
// =============================================================================

app.get("/stats", async (req, res) => {
  try {
    const info = await redis.info("stats");
    const keyspace = await redis.info("keyspace");
    const dbSize = await redis.dbsize();

    res.json({
      redis: {
        keys: dbSize,
        keyspace,
      },
      database: {
        items: (await pool.query("SELECT COUNT(*) FROM items")).rows[0].count,
      },
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =============================================================================
// Root
// =============================================================================

app.get("/", (req, res) => {
  res.json({
    message: "Three-Tier API — ECS Fargate + PostgreSQL + Redis",
    endpoints: {
      "GET /health": "Service health with DB + Redis status",
      "GET /info": "App metadata and runtime info",
      "GET /items": "List all items (cached 30s)",
      "GET /items/:id": "Get single item (cached 60s)",
      "POST /items": "Create item { name, description }",
      "PUT /items/:id": "Update item",
      "DELETE /items/:id": "Delete item",
      "GET /stats": "Cache and database statistics",
    },
  });
});

module.exports = app;
