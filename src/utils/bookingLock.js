// ============================================================
// Booking lock utility: serialize slot booking per turf+date
// ============================================================
const BookingLock = require("../models/BookingLock");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Run fn() while holding the lock for one turf+date. Retries briefly
// while another request holds it; stale locks expire via TTL (10s).
async function withBookingLock(turfId, date, fn) {
  const key = `${turfId}:${date}`;
  let lock = null;
  for (let attempt = 0; attempt < 50 && !lock; attempt++) {
    try {
      lock = await BookingLock.create({ key, expiresAt: new Date(Date.now() + 10000) });
    } catch (err) {
      if (err.code !== 11000) throw err; // someone else holds it
      await BookingLock.deleteOne({ key, expiresAt: { $lt: new Date() } });
      await sleep(100);
    }
  }
  if (!lock) {
    const err = new Error("This slot is being booked right now, please retry");
    err.status = 409;
    throw err;
  }
  try {
    return await fn();
  } finally {
    await BookingLock.deleteOne({ _id: lock._id }).catch(() => {});
  }
}

module.exports = { withBookingLock };
