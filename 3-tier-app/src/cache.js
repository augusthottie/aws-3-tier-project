const Redis = require("ioredis");

const redis = new Redis({
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  maxRetriesPerRequest: 3,
  retryStrategy(times) {
    if (times > 3) return null;
    return Math.min(times * 200, 2000);
  },
});

redis.on("connect", () => console.log("Redis connected"));
redis.on("error", (err) => console.error("Redis error:", err.message));

async function healthCheck() {
  try {
    const pong = await redis.ping();
    return { connected: pong === "PONG", latency: await measureLatency() };
  } catch (error) {
    return { connected: false, error: error.message };
  }
}

async function measureLatency() {
  const start = Date.now();
  await redis.ping();
  return Date.now() - start;
}

module.exports = { redis, healthCheck };
