// ============================================================
// Dashboard routes: role-wise stats from real DB data
// ============================================================
const express = require("express");
const Turf = require("../models/Turf");
const Booking = require("../models/Booking");
const { verifyToken } = require("../middleware/auth");
const { asyncHandler, todayDhaka } = require("../utils/validate");
const { adminStats } = require("./admin");

const router = express.Router();
const sumPaid = (bookings) =>
  bookings.filter((b) => b.paymentStatus === "paid" && b.status !== "cancelled").reduce((s, b) => s + b.totalPrice, 0);
const byStatus = (bookings) =>
  bookings.reduce((acc, b) => ({ ...acc, [b.status]: (acc[b.status] || 0) + 1 }), {});

// GET /api/dashboard/stats -> real DB numbers, different per role.
router.get("/stats", verifyToken, asyncHandler(async (req, res) => {
  const { role, _id } = req.user;
  let stats;
  if (role === "player") {
    const mine = await Booking.find({ player: _id });
    stats = {
      totalBookings: mine.length,
      upcoming: mine.filter((b) =>
        ["pending", "paid", "approved"].includes(b.status) && b.date >= todayDhaka()).length,
      totalSpent: sumPaid(mine),
      byStatus: byStatus(mine),
    };
  } else if (role === "owner") {
    const myTurfs = await Turf.find({ owner: _id }).select("_id isActive");
    const bookings = await Booking.find({ turf: { $in: myTurfs.map((t) => t._id) } });
    stats = {
      myTurfs: myTurfs.length,
      activeTurfs: myTurfs.filter((t) => t.isActive).length,
      totalBookings: bookings.length,
      pendingApprovals: bookings.filter((b) => b.status === "paid").length,
      earnings: sumPaid(bookings),
      byStatus: byStatus(bookings),
    };
  } else {
    stats = await adminStats();
  }
  res.json({ role, stats });
}));

module.exports = router;
