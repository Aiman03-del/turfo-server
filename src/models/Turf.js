// ============================================================
// Turf model: owner, location, price, sport, active flag
// ============================================================
const mongoose = require("mongoose");

// A turf (football/cricket ground) listed by an owner.
const turfSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: "", maxlength: 2000 },
    location: { type: String, required: true, trim: true, maxlength: 200 },
    pricePerHour: { type: Number, required: true, min: [1, "pricePerHour must be at least 1"] },
    sport: { type: String, enum: ["football", "cricket", "both"], default: "football", index: true },
    imageUrl: { type: String, default: "", maxlength: 1000 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Turf", turfSchema);
