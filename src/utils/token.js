// ============================================================
// Token utility: sign JWT for logged-in user
// ============================================================
const jwt = require("jsonwebtoken");

// Creates the JWT we send to the client after login/register.
// Only the user id goes inside; role is always re-read from the DB.
function createToken(user) {
  return jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });
}

// Shape of the user object the client receives (never the password).
function publicUser(user) {
  return { id: user._id, name: user.name, email: user.email, role: user.role };
}

module.exports = { createToken, publicUser };
