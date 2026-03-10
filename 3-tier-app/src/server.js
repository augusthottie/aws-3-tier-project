const app = require("./app");
const { initDatabase } = require("./db");

const PORT = process.env.PORT || 3000;

async function start() {
  try {
    await initDatabase();
    console.log("Database initialized");

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Three-Tier API running on port ${PORT} (via Bun)`);
    });
  } catch (error) {
    console.error("Failed to start:", error.message);
    process.exit(1);
  }
}

start();
