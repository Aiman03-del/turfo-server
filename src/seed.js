// ============================================================
// Seed script: demo users per role + sample turfs
// ============================================================
// Creates/repairs demo accounts + sample turfs + one sample booking.
// Idempotent: safe to run repeatedly. Run: npm run seed
// Demo logins (change/remove before real deployment):
//   admin@turfo.com / admin123   (admin)
//   owner@turfo.com / owner123   (owner)
//   player@turfo.com / player123 (player)
require("dotenv").config();
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const connectDB = require("./config/db");
const User = require("./models/User");
const Turf = require("./models/Turf");
const Booking = require("./models/Booking");

const DEMO_TURFS = [
  { name: "Green Arena Uttara", location: "Uttara, Dhaka", pricePerHour: 1500, sport: "football", description: "Floodlit 7-a-side turf with changing room." },
  { name: "Mirpur Cricket Cage", location: "Mirpur, Dhaka", pricePerHour: 1200, sport: "cricket", description: "Net practice cage, bowling machine available." },
  { name: "Dhanmondi Playfield", location: "Dhanmondi, Dhaka", pricePerHour: 2000, sport: "both", description: "Premium turf for football and box cricket." },
  { name: "Banani Rooftop Turf", location: "Banani, Dhaka", pricePerHour: 1800, sport: "football", description: "Rooftop turf, evening slots under lights." },
];

async function seed() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is missing in server/.env");
  await connectDB();

  // Upsert each demo account to its known role/password/unblocked state,
  // so re-running seed always restores working test logins.
  const make = async (name, email, password, role) => {
    const passwordHash = await bcrypt.hash(password, 10);
    return User.findOneAndUpdate(
      { email },
      { $set: { name, role, passwordHash, isBlocked: false } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  };
  await make("Admin", "admin@turfo.com", "admin123", "admin");
  const owner = await make("Turf Owner", "owner@turfo.com", "owner123", "owner");
  const player = await make("Demo Player", "player@turfo.com", "player123", "player");

  const turfs = [];
  for (const t of DEMO_TURFS) {
    turfs.push(await Turf.findOneAndUpdate(
      { owner: owner._id, name: t.name },
      { $set: { ...t, owner: owner._id, isActive: true } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ));
  }

  // One upcoming paid sample booking for the demo player (idempotent:
  // skipped if that player already has a booking on that turf/date).
  const date = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const existing = await Booking.findOne({ player: player._id, turf: turfs[0]._id, date });
  if (!existing) {
    const clash = await Booking.findOne({
      turf: turfs[0]._id, date, status: { $ne: "cancelled" },
      startTime: { $lt: "19:00" }, endTime: { $gt: "17:00" },
    });
    if (!clash) {
      await Booking.create({
        turf: turfs[0]._id, player: player._id, date,
        startTime: "17:00", endTime: "19:00",
        totalPrice: 2 * turfs[0].pricePerHour,
        status: "paid", paymentStatus: "paid", paymentId: "mock_seed",
      });
    }
  }
  console.log("Seed done: 3 demo users, 4 turfs, sample booking ensured");
  await mongoose.disconnect();
}

if (require.main === module) {
  seed().catch(async (err) => { console.error(err); await mongoose.disconnect().catch(() => {}); process.exit(1); });
}
module.exports = seed;
