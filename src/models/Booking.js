// ============================================================
// Booking model: player, turf, date/time slot, status, payment
// ============================================================
const mongoose = require("mongoose");

// A player's booking of one turf for one date and time range.
// Times are "HH:MM" strings (24h) so overlap checks stay simple.
// Status flow: pending -> paid -> approved -> completed, or -> cancelled.
const bookingSchema = new mongoose.Schema(
  {
    turf: { type: mongoose.Schema.Types.ObjectId, ref: "Turf", required: true },
    player: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    startTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    endTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    totalPrice: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ["pending", "paid", "approved", "completed", "cancelled"],
      default: "pending",
    },
    paymentStatus: { type: String, enum: ["unpaid", "paid", "failed"], default: "unpaid" },
    paymentId: { type: String, default: "" }, // Stripe session id / mock id
  },
  { timestamps: true }
);

bookingSchema.index({ turf: 1, date: 1, status: 1 }); // double-booking check
bookingSchema.index({ player: 1, createdAt: -1 });

module.exports = mongoose.model("Booking", bookingSchema);
