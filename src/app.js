// ============================================================
// Express app setup: CORS, JSON, routes mounting, error handler
// ============================================================
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");

// CORS allowlist: CLIENT_URL may be a comma-separated list so the
// deployed client (and a preview URL) can both be allowed, e.g.
// CLIENT_URL=https://turfo.vercel.app,http://localhost:3000
// CORS_ORIGINS is accepted as an alias. Non-browser requests (no
// Origin header, e.g. curl / Stripe webhook) are always allowed.
function allowedOrigins() {
  const raw = process.env.CLIENT_URL || process.env.CORS_ORIGINS || "http://localhost:3000";
  const list = raw.split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
  if (!list.includes("http://localhost:3000")) list.push("http://localhost:3000");
  return list;
}

function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({
    origin(origin, cb) {
      if (!origin || allowedOrigins().includes(origin.replace(/\/$/, ""))) return cb(null, true);
      return cb(null, false); // no CORS headers -> browser blocks it
    },
  }));

  // Stripe webhook needs the RAW body (signature check), parsed before JSON.
  app.use("/api/payments/webhook", express.raw({ type: "application/json" }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/", (req, res) => res.json({ message: "Turfo API is running" }));
  app.get("/api/health", (req, res) => res.json({
    ok: true,
    db: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
  }));
  app.use("/api/auth", require("./routes/auth"));
  app.use("/api/turfs", require("./routes/turfs"));
  app.use("/api/bookings", require("./routes/bookings"));
  app.use("/api/payments", require("./routes/payments"));
  app.use("/api/admin", require("./routes/admin"));
  app.use("/api/dashboard", require("./routes/dashboard"));

  app.use((req, res) => res.status(404).json({ message: "Route not found" }));
  // One error shape; client errors (bad id, validation, duplicate) are
  // 4xx, not 500.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let status = err.status || 500;
    let message = err.message || "Server error";
    if (err.name === "CastError") { status = 400; message = `Invalid ${err.path || "id"}`; }
    else if (err.name === "ValidationError") {
      status = 400;
      message = Object.values(err.errors).map((e) => e.message).join("; ");
    } else if (err.code === 11000) { status = 409; message = "Already exists (duplicate value)"; }
    else if (err.type === "entity.parse.failed") { status = 400; message = "Invalid JSON body"; }
    else if (err.type === "entity.too.large") { status = 413; message = "Request body too large"; }
    if (status >= 500) console.error(err);
    res.status(status).json({ message: status >= 500 && process.env.NODE_ENV === "production" ? "Server error" : message });
  });
  return app;
}

module.exports = createApp;
