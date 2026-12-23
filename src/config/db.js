// ============================================================
// Database connection: MongoDB via Mongoose
// ============================================================
const mongoose = require("mongoose");

// Connects to MongoDB once when the server starts.
async function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is missing in server/.env");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  console.log("MongoDB connected");
}

module.exports = connectDB;
