// ============================================================
// Turf routes: list/search/filter/sort/pagination + CRUD with ownership
// ============================================================
const express = require("express");
const Turf = require("../models/Turf");
const Booking = require("../models/Booking");
const { verifyToken, requireRole } = require("../middleware/auth");
const { asyncHandler, escapeRegex, isObjectId, parsePagination, todayDhaka } = require("../utils/validate");

const router = express.Router();
const SPORTS = ["football", "cricket", "both"];

// Validate/normalise turf fields. Returns { error } or { fields }.
function cleanTurfInput(body, partial) {
  const fields = {};
  const str = (key, max) => {
    if (body[key] === undefined) return null;
    if (typeof body[key] !== "string") return `${key} must be text`;
    fields[key] = body[key].trim().slice(0, max);
    return null;
  };
  for (const [key, max] of [["name", 120], ["location", 200], ["description", 2000], ["imageUrl", 1000]]) {
    const err = str(key, max);
    if (err) return { error: err };
  }
  if (!partial || fields.name !== undefined) {
    if (!fields.name) return { error: "Name is required" };
  }
  if (!partial || fields.location !== undefined) {
    if (!fields.location) return { error: "Location is required" };
  }
  if (body.pricePerHour !== undefined) {
    const price = Number(body.pricePerHour);
    if (!Number.isFinite(price) || price < 1) return { error: "pricePerHour must be a number of at least 1" };
    fields.pricePerHour = price;
  } else if (!partial) return { error: "pricePerHour is required" };
  if (body.sport !== undefined) {
    if (!SPORTS.includes(body.sport)) return { error: `sport must be one of: ${SPORTS.join(", ")}` };
    fields.sport = body.sport;
  }
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") return { error: "isActive must be true or false" };
    fields.isActive = body.isActive;
  }
  return { fields };
}

// GET /api/turfs?q=&location=&sport=&minPrice=&maxPrice=&sort=&page=&limit=
// Public listing: server-side search, filter, sort, pagination.
router.get("/", asyncHandler(async (req, res) => {
  const { q, location, sport, minPrice, maxPrice, sort = "newest" } = req.query;
  const filter = { isActive: true };
  if (q) filter.name = { $regex: escapeRegex(q), $options: "i" };
  if (location) filter.location = { $regex: escapeRegex(location), $options: "i" };
  if (sport) {
    if (!SPORTS.includes(sport)) return res.status(400).json({ message: `sport must be one of: ${SPORTS.join(", ")}` });
    filter.sport = sport;
  }
  const price = {};
  if (minPrice !== undefined && minPrice !== "") {
    if (!Number.isFinite(Number(minPrice))) return res.status(400).json({ message: "minPrice must be a number" });
    price.$gte = Number(minPrice);
  }
  if (maxPrice !== undefined && maxPrice !== "") {
    if (!Number.isFinite(Number(maxPrice))) return res.status(400).json({ message: "maxPrice must be a number" });
    price.$lte = Number(maxPrice);
  }
  if (Object.keys(price).length) filter.pricePerHour = price;

  const sortMap = {
    newest: { createdAt: -1 }, oldest: { createdAt: 1 },
    priceAsc: { pricePerHour: 1 }, priceDesc: { pricePerHour: -1 },
    nameAsc: { name: 1 },
  };
  const { page, limit } = parsePagination(req.query, 9);
  const [turfs, total] = await Promise.all([
    Turf.find(filter).populate("owner", "name email")
      .sort(sortMap[sort] || sortMap.newest).skip((page - 1) * limit).limit(limit),
    Turf.countDocuments(filter),
  ]);
  res.json({ turfs, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
}));

// GET /api/turfs/mine -> owner's own turfs (admin: all). Before /:id.
router.get("/mine", verifyToken, requireRole("owner", "admin"), asyncHandler(async (req, res) => {
  const filter = req.user.role === "admin" ? {} : { owner: req.user._id };
  res.json({ turfs: await Turf.find(filter).sort({ createdAt: -1 }) });
}));

// GET /api/turfs/:id
router.get("/:id", asyncHandler(async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(404).json({ message: "Turf not found" });
  const turf = await Turf.findById(req.params.id).populate("owner", "name email");
  if (!turf) return res.status(404).json({ message: "Turf not found" });
  res.json({ turf });
}));

// POST /api/turfs -> owner/admin creates a turf (owner = caller)
router.post("/", verifyToken, requireRole("owner", "admin"), asyncHandler(async (req, res) => {
  const { error, fields } = cleanTurfInput(req.body || {}, false);
  if (error) return res.status(400).json({ message: error });
  const turf = await Turf.create({ owner: req.user._id, ...fields });
  res.status(201).json({ turf });
}));

// Only the turf's owner (or admin) may change it.
async function loadOwnTurf(req, res) {
  if (!isObjectId(req.params.id)) { res.status(404).json({ message: "Turf not found" }); return null; }
  const turf = await Turf.findById(req.params.id);
  if (!turf) { res.status(404).json({ message: "Turf not found" }); return null; }
  if (turf.owner.toString() !== req.user._id.toString() && req.user.role !== "admin") {
    res.status(403).json({ message: "You can only change your own turfs" });
    return null;
  }
  return turf;
}

// PUT /api/turfs/:id
router.put("/:id", verifyToken, requireRole("owner", "admin"), asyncHandler(async (req, res) => {
  const turf = await loadOwnTurf(req, res);
  if (!turf) return;
  const { error, fields } = cleanTurfInput(req.body || {}, true);
  if (error) return res.status(400).json({ message: error });
  Object.assign(turf, fields); // owner field is never client-settable
  await turf.save();
  res.json({ turf });
}));

// DELETE /api/turfs/:id — blocked while upcoming bookings exist
// (deactivate with isActive=false instead, so history stays intact).
router.delete("/:id", verifyToken, requireRole("owner", "admin"), asyncHandler(async (req, res) => {
  const turf = await loadOwnTurf(req, res);
  if (!turf) return;
  const upcoming = await Booking.countDocuments({
    turf: turf._id, status: { $ne: "cancelled" }, date: { $gte: todayDhaka() },
  });
  if (upcoming > 0) {
    return res.status(409).json({
      message: `Cannot delete: ${upcoming} upcoming booking(s). Cancel them or set isActive=false.`,
    });
  }
  await turf.deleteOne();
  res.json({ message: "Turf deleted" });
}));

module.exports = router;
