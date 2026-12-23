// ============================================================
// Payment routes: Stripe checkout, confirm, webhook verification
// ============================================================
const express = require("express");
const Booking = require("../models/Booking");
const { verifyToken } = require("../middleware/auth");
const { asyncHandler, isObjectId } = require("../utils/validate");
const { getStripe, webhookSecret, demoPaymentsAllowed, clientUrl } = require("../utils/stripe");

const router = express.Router();

// Mark a booking paid exactly once, and never resurrect a cancelled one.
async function markPaid(booking, paymentId) {
  if (booking.paymentStatus === "paid") return booking;
  if (booking.status === "cancelled") return booking;
  booking.paymentStatus = "paid";
  if (booking.status === "pending") booking.status = "paid";
  booking.paymentId = paymentId;
  await booking.save();
  return booking;
}

async function loadPayable(req, res, bookingId) {
  if (!isObjectId(bookingId)) { res.status(404).json({ message: "Booking not found" }); return null; }
  const booking = await Booking.findById(bookingId).populate("turf", "name");
  if (!booking) { res.status(404).json({ message: "Booking not found" }); return null; }
  if (booking.player.toString() !== req.user._id.toString()) {
    res.status(403).json({ message: "Not your booking" }); return null;
  }
  return booking;
}

// POST /api/payments/checkout { bookingId }
// With a real Stripe test key: returns { url } for Stripe Checkout; the
// booking is marked paid only after server-side verification (webhook
// signature, or POST /confirm retrieving the session from Stripe).
// Without a key: graceful demo payment { mock: true, demo: true }.
router.post("/checkout", verifyToken, asyncHandler(async (req, res) => {
  const booking = await loadPayable(req, res, req.body?.bookingId);
  if (!booking) return;
  if (booking.paymentStatus === "paid") return res.status(400).json({ message: "Already paid" });
  if (booking.status !== "pending") {
    return res.status(409).json({ message: `A ${booking.status} booking cannot be paid` });
  }
  if (!(booking.totalPrice > 0)) return res.status(400).json({ message: "Booking amount must be positive" });

  const stripe = getStripe();
  if (!stripe) {
    if (!demoPaymentsAllowed()) {
      return res.status(501).json({ message: "Payments not configured (STRIPE_SECRET_KEY missing)" });
    }
    await markPaid(booking, "mock_" + Date.now());
    return res.json({ mock: true, demo: true, message: "Demo payment successful (Stripe not configured)", booking });
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    line_items: [{
      price_data: {
        currency: "bdt",
        product_data: { name: `Turf booking: ${booking.turf ? booking.turf.name : "turf"}` },
        unit_amount: Math.round(booking.totalPrice * 100), // smallest unit (poisha)
      },
      quantity: 1,
    }],
    metadata: { bookingId: booking._id.toString() },
    success_url: `${clientUrl()}/my-bookings?paid=1&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${clientUrl()}/my-bookings?paid=0`,
  });
  booking.paymentId = session.id;
  await booking.save();
  res.json({ url: session.url, sessionId: session.id });
}));

// POST /api/payments/confirm { sessionId }
// Server-side verification fallback for when the webhook cannot reach
// this server (e.g. local sandbox): we ask Stripe directly whether the
// session was paid, and check amount/currency/booking match. The
// browser's word is never trusted.
router.post("/confirm", verifyToken, asyncHandler(async (req, res) => {
  const stripe = getStripe();
  if (!stripe) return res.status(501).json({ message: "Stripe not configured (demo mode: checkout already marks paid)" });
  const sessionId = req.body?.sessionId;
  if (typeof sessionId !== "string" || !sessionId) {
    return res.status(400).json({ message: "sessionId is required" });
  }
  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch {
    return res.status(400).json({ message: "Unknown Stripe session" });
  }
  const booking = await loadPayable(req, res, session.metadata?.bookingId);
  if (!booking) return;
  if (session.payment_status !== "paid") {
    return res.status(402).json({ message: "Payment not completed", paymentStatus: session.payment_status });
  }
  if (session.amount_total !== Math.round(booking.totalPrice * 100) || session.currency !== "bdt") {
    return res.status(400).json({ message: "Paid amount does not match booking" });
  }
  await markPaid(booking, session.id);
  res.json({ message: "Payment verified", booking });
}));

// POST /api/payments/webhook — Stripe calls this; signature is verified
// against the RAW body (mounted in app.js) before anything is marked paid.
router.post("/webhook", asyncHandler(async (req, res) => {
  const stripe = getStripe();
  const secret = webhookSecret();
  if (!stripe || !secret) return res.status(501).json({ message: "Stripe webhook not configured" });
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], secret);
  } catch (err) {
    return res.status(400).send(`Webhook signature failed: ${err.message}`);
  }
  const session = event.data?.object || {};
  const bookingId = session.metadata?.bookingId;
  if (isObjectId(bookingId)) {
    if (event.type === "checkout.session.completed" && session.payment_status === "paid") {
      const booking = await Booking.findById(bookingId);
      if (booking && session.currency === "bdt" && session.amount_total === Math.round(booking.totalPrice * 100)) {
        await markPaid(booking, session.id);
      }
    } else if (["checkout.session.expired", "checkout.session.async_payment_failed"].includes(event.type)) {
      await Booking.updateOne(
        { _id: bookingId, paymentStatus: { $ne: "paid" }, status: "pending" },
        { paymentStatus: "failed" }
      );
    }
  }
  res.json({ received: true });
}));

module.exports = router;
