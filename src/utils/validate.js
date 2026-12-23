// ============================================================
// Validation helpers: ids, dates, times, prices, strings
// ============================================================
const mongoose = require("mongoose");

const isObjectId = (v) => typeof v === "string" && mongoose.isValidObjectId(v);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isEmail = (v) => typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

// Wrap async route handlers so rejections reach the error handler
// (Express 4 does not catch them itself -> request would hang).
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function parsePagination(query, defaultLimit = 9) {
  const page = Number.parseInt(query.page, 10);
  const limit = Number.parseInt(query.limit, 10);
  return {
    page: Number.isFinite(page) && page > 0 ? page : 1,
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(50, limit) : defaultLimit,
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const toMinutes = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

function isRealDate(s) {
  if (!DATE_RE.test(s || "")) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d) && d.toISOString().slice(0, 10) === s;
}

// "Today" in Bangladesh, where all turfs are, regardless of server TZ.
function todayDhaka() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
}

// Returns an error message string, or null when date/time range is bookable.
function validateSlot(date, startTime, endTime) {
  if (!isRealDate(date)) return "date must be a real date in YYYY-MM-DD format";
  if (!TIME_RE.test(startTime || "") || !TIME_RE.test(endTime || "")) {
    return "startTime and endTime must be HH:MM (24h)";
  }
  const mins = toMinutes(endTime) - toMinutes(startTime);
  if (mins <= 0) return "End time must be after start time";
  if (mins < 30) return "Minimum booking is 30 minutes";
  if (mins > 12 * 60) return "Maximum booking is 12 hours";
  const today = todayDhaka();
  if (date < today) return "Cannot book a date in the past";
  if (date === today) {
    // Same-day slot must still be in the future (Dhaka local time).
    const now = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(new Date());
    if (toMinutes(startTime) <= toMinutes(now)) return "Cannot book a time that has already passed today";
  }
  return null;
}

module.exports = {
  isObjectId, escapeRegex, isEmail, asyncHandler, parsePagination,
  TIME_RE, DATE_RE, toMinutes, isRealDate, todayDhaka, validateSlot,
};
