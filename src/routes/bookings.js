// ============================================================
// Booking routes: create with overlap check, status flow, history
// ============================================================
const express = require("express");
const Booking = require("../models/Booking");
const Turf = require("../models/Turf");
const { verifyToken, requireRole } = require("../middleware/auth");
const { asyncHandler, isObjectId, toMinutes, validateSlot } = require("../utils/validate");
const { withBookingLock } = require("../utils/bookingLock");

const router = express.Router();
router.use(verifyToken); // every booking route needs login

// Overlap test: existing.start < new.end AND existing.end > new.start.
// Adjacent slots (10-11, 11-12) do not clash. Cancelled never blocks.
async function hasClash(turfId, date, startTime, endTime, excludeId) {
  const sameDay = await Booking.find({ turf: turfId, date, status: { $ne: "cancelled" } });
  return sameDay.some((b) =>
    (!excludeId || b._id.toString() !== excludeId.toString()) &&
    toMinutes(b.startTime) < toMinutes(endTime) && toMinutes(b.endTime) > toMinutes(startTime));
}

const priceFor = (turf, startTime, endTime) =>
  Math.round(((toMinutes(endTime) - toMinutes(startTime)) / 60) * turf.pricePerHour);

// POST /api/bookings { turfId, date, startTime, endTime }
// Business rule: no double booking. Check + insert run under a
// per-turf-date lock so simultaneous requests cannot both pass.
router.post("/", requireRole("player", "admin"), asyncHandler(async (req, res) => {
  const { turfId, date, startTime, endTime } = req.body || {};
  if (!turfId || !date || !startTime || !endTime) {
    return res.status(400).json({ message: "turfId, date, startTime, endTime are required" });
  }
  if (!isObjectId(turfId)) return res.status(404).json({ message: "Turf not available" });
  const slotError = validateSlot(date, startTime, endTime);
  if (slotError) return res.status(400).json({ message: slotError });

  const outcome = await withBookingLock(turfId, date, async () => {
    const turf = await Turf.findById(turfId);
    if (!turf || !turf.isActive) return { status: 404, body: { message: "Turf not available" } };
    if (await hasClash(turfId, date, startTime, endTime)) {
      return { status: 409, body: { message: "This time slot is already booked. Pick another time." } };
    }
    const booking = await Booking.create({
      turf: turfId, player: req.user._id, date, startTime, endTime,
      totalPrice: priceFor(turf, startTime, endTime),
    });
    return { status: 201, body: { booking } };
  });
  res.status(outcome.status).json(outcome.body);
}));

// GET /api/bookings/mine -> player's booking history with payment status
router.get("/mine", asyncHandler(async (req, res) => {
  const bookings = await Booking.find({ player: req.user._id })
    .populate("turf", "name location").sort({ createdAt: -1 });
  res.json({ bookings });
}));

// GET /api/bookings/owner -> bookings on this owner's turfs (admin: all)
router.get("/owner", requireRole("owner", "admin"), asyncHandler(async (req, res) => {
  const filter = req.user.role === "admin" ? {} : { owner: req.user._id };
  const myTurfs = await Turf.find(filter).select("_id");
  const bookings = await Booking.find({ turf: { $in: myTurfs.map((t) => t._id) } })
    .populate("turf", "name location").populate("player", "name email")
    .sort({ createdAt: -1 });
  res.json({ bookings });
}));

async function loadBooking(req, res) {
  if (!isObjectId(req.params.id)) { res.status(404).json({ message: "Booking not found" }); return null; }
  const booking = await Booking.findById(req.params.id).populate("turf", "name location owner pricePerHour");
  if (!booking) { res.status(404).json({ message: "Booking not found" }); return null; }
  return booking;
}
const parties = (req, booking) => ({
  isPlayer: booking.player.toString() === req.user._id.toString(),
  // turf may be null if it was deleted after the booking ended
  isOwner: !!booking.turf && booking.turf.owner.toString() === req.user._id.toString(),
  isAdmin: req.user.role === "admin",
});

// GET /api/bookings/:id -> player, turf owner, or admin only
router.get("/:id", asyncHandler(async (req, res) => {
  const booking = await loadBooking(req, res);
  if (!booking) return;
  const { isPlayer, isOwner, isAdmin } = parties(req, booking);
  if (!isPlayer && !isOwner && !isAdmin) return res.status(403).json({ message: "Not your booking" });
  res.json({ booking });
}));

// PUT /api/bookings/:id { date?, startTime?, endTime? }
// Player may reschedule own booking only while pending/unpaid;
// overlap + price are re-checked server-side under the slot lock.
router.put("/:id", asyncHandler(async (req, res) => {
  const booking = await loadBooking(req, res);
  if (!booking) return;
  const { isPlayer, isAdmin } = parties(req, booking);
  if (!isPlayer && !isAdmin) return res.status(403).json({ message: "You can only change your own bookings" });
  if (booking.status !== "pending" || booking.paymentStatus === "paid") {
    return res.status(409).json({ message: "Only a pending, unpaid booking can be rescheduled" });
  }
  const date = req.body?.date ?? booking.date;
  const startTime = req.body?.startTime ?? booking.startTime;
  const endTime = req.body?.endTime ?? booking.endTime;
  const slotError = validateSlot(date, startTime, endTime);
  if (slotError) return res.status(400).json({ message: slotError });
  if (!booking.turf) return res.status(409).json({ message: "Turf no longer exists" });

  const outcome = await withBookingLock(booking.turf._id, date, async () => {
    if (await hasClash(booking.turf._id, date, startTime, endTime, booking._id)) {
      return { status: 409, body: { message: "This time slot is already booked. Pick another time." } };
    }
    booking.date = date; booking.startTime = startTime; booking.endTime = endTime;
    booking.totalPrice = priceFor(booking.turf, startTime, endTime);
    await booking.save();
    return { status: 200, body: { booking } };
  });
  res.status(outcome.status).json(outcome.body);
}));

// PUT /api/bookings/:id/status { status }
// Flow: pending -(payment)-> paid -(owner)-> approved -(owner)-> completed
//       pending|paid|approved -> cancelled (player, owner, or admin)
// "paid"/"pending" can never be set here; payment sets "paid".
const TRANSITIONS = {
  approved: { from: ["paid"], who: ["owner", "admin"] },
  completed: { from: ["approved"], who: ["owner", "admin"] },
  cancelled: { from: ["pending", "paid", "approved"], who: ["player", "owner", "admin"] },
};
router.put("/:id/status", asyncHandler(async (req, res) => {
  const { status } = req.body || {};
  if (!["pending", "paid", "approved", "completed", "cancelled"].includes(status)) {
    return res.status(400).json({ message: "Invalid status" });
  }
  const booking = await loadBooking(req, res);
  if (!booking) return;
  const rule = TRANSITIONS[status];
  if (!rule) return res.status(400).json({ message: `Status "${status}" is set by payment, not manually` });
  const { isPlayer, isOwner, isAdmin } = parties(req, booking);
  const actorOk =
    (rule.who.includes("player") && isPlayer) ||
    (rule.who.includes("owner") && isOwner) ||
    (rule.who.includes("admin") && isAdmin);
  if (!actorOk) return res.status(403).json({ message: "You cannot set this status" });
  if (!rule.from.includes(booking.status)) {
    return res.status(409).json({
      message: `Cannot move a ${booking.status} booking to ${status}`,
    });
  }
  booking.status = status;
  await booking.save();
  res.json({ booking });
}));

// DELETE /api/bookings/:id -> own cancelled booking only (admin: any cancelled)
router.delete("/:id", asyncHandler(async (req, res) => {
  const booking = await loadBooking(req, res);
  if (!booking) return;
  const { isPlayer, isAdmin } = parties(req, booking);
  if (!isPlayer && !isAdmin) return res.status(403).json({ message: "You can only delete your own bookings" });
  if (booking.status !== "cancelled") {
    return res.status(409).json({ message: "Cancel the booking before deleting it" });
  }
  await booking.deleteOne();
  res.json({ message: "Booking deleted" });
}));

module.exports = router;
