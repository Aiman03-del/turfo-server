// ============================================================
// Booking lock model: prevents double-booking race condition
// ============================================================
const mongoose = require("mongoose");

// Short-lived distributed lock, one per turf+date, so two simultaneous
// booking requests cannot both pass the overlap check (check-then-insert
// race). Unique index makes acquisition atomic even across server
// instances; TTL index cleans up if a holder crashes.
const bookingLockSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true }, // `${turfId}:${date}`
  expiresAt: { type: Date, required: true, expires: 0 },
});

module.exports = mongoose.model("BookingLock", bookingLockSchema);
