// ============================================================
// Auth middleware: verifyToken (JWT) + requireRole (role check)
// ============================================================
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { isObjectId } = require("../utils/validate");

// verifyToken: runs before every private route. Reads
// "Authorization: Bearer <token>", verifies the JWT, then attaches the
// fresh user from DB (so role changes / blocking apply immediately).
async function verifyToken(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
    if (!token) return res.status(401).json({ message: "Login required" });
    if (!process.env.JWT_SECRET) return res.status(500).json({ message: "Server auth not configured" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (!isObjectId(decoded.id)) return res.status(401).json({ message: "Invalid or expired token" });
    const user = await User.findById(decoded.id);
    if (!user) return res.status(401).json({ message: "User not found" });
    if (user.isBlocked) return res.status(403).json({ message: "Your account is blocked" });

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}

// requireRole("owner", "admin"): even with a valid token, a user
// outside these roles gets 403. Must run after verifyToken.
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ message: "Login required" });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: `Only ${roles.join(" or ")} can do this` });
    }
    next();
  };
}

module.exports = { verifyToken, requireRole };
