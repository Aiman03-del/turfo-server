// ============================================================
// Stripe utility: lazy client, demo-mode detection
// ============================================================
// Stripe is optional. A real test/live key enables Stripe Checkout
// (verified server-side via webhook signature + session retrieve).
// Missing/placeholder key -> graceful demo ("mock") payment so the
// full flow can be demoed. Set ALLOW_DEMO_PAYMENTS=false to disable
// the demo fallback (recommended once real keys are in production).
let cachedKey = null;
let cachedClient = null;

function realKey(value) {
  if (!value) return null;
  const v = String(value).trim();
  if (!v || /xxx|placeholder|your[_-]/i.test(v)) return null; // .env.example placeholders
  return v;
}

function getStripe() {
  const key = realKey(process.env.STRIPE_SECRET_KEY);
  if (!key) return null;
  if (key !== cachedKey) {
    cachedKey = key;
    cachedClient = require("stripe")(key);
  }
  return cachedClient;
}

const webhookSecret = () => realKey(process.env.STRIPE_WEBHOOK_SECRET);
const demoPaymentsAllowed = () => process.env.ALLOW_DEMO_PAYMENTS !== "false";
const clientUrl = () =>
  (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim().replace(/\/$/, "");

module.exports = { getStripe, webhookSecret, demoPaymentsAllowed, clientUrl, realKey };
