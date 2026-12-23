// ============================================================
// Admin routes: users, role change, block, payments, stats
// ============================================================
const express = require("express");
const User = require("../models/User");
const Turf = require("../models/Turf");
const Booking = require("../models/Booking");
const { verifyToken, requireRole } = require("../middleware/auth");
const { asyncHandler, escapeRegex, isObjectId, parsePagination } = require("../utils/validate");
const { publicUser } = require("../utils/token");

const router = express.Router();
router.use(verifyToken, requireRole("admin")); // valid token alone is not enough

// _id included alongside id: existing client keys rows by u._id.
const adminUser = (u) => ({ ...publicUser(u), _id: u._id, isBlocked: u.isBlocked, createdAt: u.createdAt });

// GET /api/admin/users?q=&role=&page=&limit=
router.get("/users", asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.q) {
    const rx = { $regex: escapeRegex(req.query.q), $options: "i" };
    filter.$or = [{ name: rx }, { email: rx }];
  }
  if (req.query.role) {
    if (!["player", "owner", "admin"].includes(req.query.role)) {
      return res.status(400).json({ message: "Invalid role filter" });
    }
    filter.role = req.query.role;
  }
  const { page, limit } = parsePagination(req.query, 50);
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    User.countDocuments(filter),
  ]);
  res.json({ users: users.map(adminUser), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
}));

// PUT /api/admin/users/:id { role?, isBlocked? }
// An admin cannot block or demote themselves (lockout protection).
router.put("/users/:id", asyncHandler(async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(404).json({ message: "User not found" });
  const { role, isBlocked } = req.body || {};
  if (role === undefined && isBlocked === undefined) {
    return res.status(400).json({ message: "Provide role and/or isBlocked" });
  }
  if (role !== undefined && !["player", "owner", "admin"].includes(role)) {
    return res.status(400).json({ message: "Role must be player, owner or admin" });
  }
  if (isBlocked !== undefined && typeof isBlocked !== "boolean") {
    return res.status(400).json({ message: "isBlocked must be true or false" });
  }
  const user = await User.findById(req.params.id);
  if (!user) return res.status(404).json({ message: "User not found" });
  const isSelf = user._id.toString() === req.user._id.toString();
  if (isSelf && isBlocked === true) return res.status(400).json({ message: "You cannot block yourself" });
  if (isSelf && role !== undefined && role !== "admin") {
    return res.status(400).json({ message: "You cannot demote yourself" });
  }
  if (role !== undefined) user.role = role;
  if (isBlocked !== undefined) user.isBlocked = isBlocked;
  await user.save();
  res.json({ user: adminUser(user) });
}));

// GET /api/admin/payments?page=&limit= -> bookings that have a payment
router.get("/payments", asyncHandler(async (req, res) => {
  const filter = { paymentStatus: { $ne: "unpaid" } };
  const { page, limit } = parsePagination(req.query, 50);
  const [payments, total] = await Promise.all([
    Booking.find(filter).populate("turf", "name").populate("player", "name email")
      .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Booking.countDocuments(filter),
  ]);
  res.json({ payments, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
}));

async function adminStats() {
  const [users, turfs, bookings, paidAgg, byRole] = await Promise.all([
    User.countDocuments(), Turf.countDocuments(), Booking.countDocuments(),
    Booking.aggregate([
      { $match: { paymentStatus: "paid", status: { $ne: "cancelled" } } },
      { $group: { _id: null, revenue: { $sum: "$totalPrice" }, count: { $sum: 1 } } },
    ]),
    User.aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }]),
  ]);
  return {
    users, turfs, bookings,
    revenue: paidAgg[0]?.revenue || 0,
    paidBookings: paidAgg[0]?.count || 0,
    usersByRole: Object.fromEntries(byRole.map((r) => [r._id, r.count])),
  };
}

// GET /api/admin/stats
router.get("/stats", asyncHandler(async (req, res) => {
  res.json({ stats: await adminStats() });
}));

module.exports = router;
module.exports.adminStats = adminStats;
