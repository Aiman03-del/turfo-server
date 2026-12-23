// ============================================================
// Auth routes: register, login, Google login, current user
// ============================================================
const express = require("express");
const bcrypt = require("bcryptjs");
const { OAuth2Client } = require("google-auth-library");
const User = require("../models/User");
const { verifyToken } = require("../middleware/auth");
const { createToken, publicUser } = require("../utils/token");
const { asyncHandler, isEmail } = require("../utils/validate");

const router = express.Router();
const normEmail = (e) => (typeof e === "string" ? e.trim().toLowerCase() : "");

// POST /api/auth/register { name, email, password, role? }
// role may be "player" or "owner" at signup. Admin is never self-registered.
router.post("/register", asyncHandler(async (req, res) => {
  const { name, password, role } = req.body || {};
  const email = normEmail(req.body?.email);
  if (typeof name !== "string" || !name.trim() || !email || typeof password !== "string" || !password) {
    return res.status(400).json({ message: "Name, email and password are required" });
  }
  if (!isEmail(email)) return res.status(400).json({ message: "Invalid email address" });
  if (password.length < 6) return res.status(400).json({ message: "Password must be at least 6 characters" });
  if (role !== undefined && !["player", "owner"].includes(role)) {
    return res.status(400).json({ message: "Role must be player or owner" });
  }
  if (await User.findOne({ email })) return res.status(409).json({ message: "Email already registered" });
  const user = await User.create({
    name: name.trim(), email,
    passwordHash: await bcrypt.hash(password, 10),
    role: role === "owner" ? "owner" : "player",
  });
  res.status(201).json({ token: createToken(user), user: publicUser(user) });
}));

// POST /api/auth/login { email, password }
router.post("/login", asyncHandler(async (req, res) => {
  const email = normEmail(req.body?.email);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!email || !password) return res.status(400).json({ message: "Email and password are required" });
  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ message: "Wrong email or password" });
  }
  if (user.isBlocked) return res.status(403).json({ message: "Your account is blocked" });
  res.json({ token: createToken(user), user: publicUser(user) });
}));

// POST /api/auth/google { credential, role? }
// Client sends the Google ID token; we verify it with Google (audience =
// GOOGLE_CLIENT_ID), then find-or-create the user and return our own JWT.
router.post("/google", asyncHandler(async (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return res.status(501).json({ message: "Google login not configured yet (GOOGLE_CLIENT_ID missing)" });
  }
  const credential = req.body?.credential;
  if (typeof credential !== "string" || !credential) {
    return res.status(400).json({ message: "Google credential is required" });
  }
  let payload;
  try {
    const ticket = await new OAuth2Client(clientId).verifyIdToken({ idToken: credential, audience: clientId });
    payload = ticket.getPayload();
  } catch {
    return res.status(401).json({ message: "Google login failed: invalid credential" });
  }
  const { sub: googleId, name } = payload;
  const email = normEmail(payload.email);
  if (!googleId || !email || payload.email_verified === false) {
    return res.status(401).json({ message: "Google account email is not verified" });
  }
  let user = await User.findOne({ $or: [{ googleId }, { email }] });
  if (!user) {
    user = await User.create({
      name: name || email.split("@")[0], email, googleId,
      role: req.body.role === "owner" ? "owner" : "player",
    });
  } else if (!user.googleId) {
    user.googleId = googleId;
    await user.save();
  }
  if (user.isBlocked) return res.status(403).json({ message: "Your account is blocked" });
  res.json({ token: createToken(user), user: publicUser(user) });
}));

// GET /api/auth/me -> current logged-in user
router.get("/me", verifyToken, (req, res) => res.json({ user: publicUser(req.user) }));

module.exports = router;
