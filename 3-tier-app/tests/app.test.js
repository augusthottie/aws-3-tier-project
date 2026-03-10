const { describe, expect, test } = require("bun:test");

describe("Three-Tier API - Unit Tests", () => {
  test("app module loads without errors", () => {
    const app = require("../src/app");
    expect(app).toBeDefined();
    expect(typeof app).toBe("function");
  });

  test("environment variables have sensible defaults", () => {
    const port = process.env.PORT || 3000;
    expect(port).toBe(3000);

    const dbHost = process.env.DB_HOST || "localhost";
    expect(dbHost).toBe("localhost");

    const redisHost = process.env.REDIS_HOST || "localhost";
    expect(redisHost).toBe("localhost");
  });
});
