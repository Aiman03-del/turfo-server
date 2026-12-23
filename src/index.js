// ============================================================
// Server entry point: env check, DB connect, listen
// ============================================================
require("dotenv").config();
const createApp = require("./app");
const connectDB = require("./config/db");

// Fail fast on missing secrets instead of failing per-request.
for (const key of ["MONGODB_URI", "JWT_SECRET"]) {
  if (!process.env[key]) {
    console.error(`${key} is missing. Copy server/.env.example to server/.env and set it.`);
    process.exit(1);
  }
}

const PORT = process.env.PORT || 5000;
connectDB()
  .then(() => createApp().listen(PORT, () => console.log(`Server running on port ${PORT}`)))
  .catch((err) => { console.error(err); process.exit(1); });
