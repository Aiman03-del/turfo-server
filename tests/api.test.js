// API integration tests: real Express app + real HTTP + in-memory Mongo.
// Run: npm test   (mongodb-memory-server is a devDependency; test-only,
// production uses MONGODB_URI / Atlas.)
process.env.JWT_SECRET = "test-secret";
process.env.CLIENT_URL = "https://turfo.example.com,http://localhost:3000";
delete process.env.STRIPE_SECRET_KEY; // demo payment mode
delete process.env.GOOGLE_CLIENT_ID;

const { test, before, after } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

let mongod, server, base;
const S = {}; // shared state across the sequential suite
const future = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

async function req(path, { method = "GET", token, body, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
}
const login = async (email, password) => {
  const r = await req("/api/auth/login", { method: "POST", body: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri();
  await require("../src/seed")(); // seeds demo accounts/turfs, then disconnects
  await mongoose.connect(process.env.MONGODB_URI);
  server = require("../src/app")().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await mongoose.disconnect();
  await mongod.stop();
});

test("health + CORS allowlist (deployed client allowed, stranger not)", async () => {
  assert.equal((await req("/api/health")).data.ok, true);
  const ok = await req("/api/turfs", { headers: { Origin: "https://turfo.example.com" } });
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://turfo.example.com");
  const bad = await req("/api/turfs", { headers: { Origin: "https://evil.example.com" } });
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
});

test("seed test accounts log in per role; wrong password + validation rejected", async () => {
  S.admin = await login("admin@turfo.com", "admin123");
  S.owner = await login("owner@turfo.com", "owner123");
  S.player = await login("player@turfo.com", "player123");
  assert.deepEqual([S.admin.user.role, S.owner.user.role, S.player.user.role], ["admin", "owner", "player"]);
  assert.equal((await req("/api/auth/login", { method: "POST", body: { email: "player@turfo.com", password: "nope123" } })).status, 401);
  assert.equal((await req("/api/auth/register", { method: "POST", body: { name: "X", email: "bad", password: "123456" } })).status, 400);
  assert.equal((await req("/api/auth/register", { method: "POST", body: { name: "X", email: "x@test.com", password: "123" } })).status, 400);
  // admin can never be self-registered
  assert.equal((await req("/api/auth/register", { method: "POST", body: { name: "X", email: "x@test.com", password: "123456", role: "admin" } })).status, 400);
  assert.equal((await req("/api/auth/register", { method: "POST", body: { name: "Dup", email: "PLAYER@turfo.com", password: "123456" } })).status, 409);
  const me = await req("/api/auth/me", { token: S.player.token });
  assert.equal(me.data.user.email, "player@turfo.com");
  assert.equal((await req("/api/auth/me")).status, 401);
  assert.equal((await req("/api/auth/me", { token: "garbage" })).status, 401);
  // Google not configured -> graceful 501, not a crash
  assert.equal((await req("/api/auth/google", { method: "POST", body: { credential: "x" } })).status, 501);
});

test("role blocking: valid token outside role gets 403", async () => {
  assert.equal((await req("/api/admin/users", { token: S.player.token })).status, 403);
  assert.equal((await req("/api/admin/users", { token: S.owner.token })).status, 403);
  assert.equal((await req("/api/turfs", { method: "POST", token: S.player.token, body: { name: "T", location: "L", pricePerHour: 100 } })).status, 403);
  assert.equal((await req("/api/bookings/owner", { token: S.player.token })).status, 403);
  const turfs = (await req("/api/turfs")).data.turfs;
  S.turf = turfs[0];
  // owner cannot book (player/admin only)
  assert.equal((await req("/api/bookings", { method: "POST", token: S.owner.token, body: { turfId: S.turf._id, date: future(30), startTime: "10:00", endTime: "11:00" } })).status, 403);
});

test("turf CRUD + ownership + validation", async () => {
  const owner2 = (await req("/api/auth/register", { method: "POST", body: { name: "Owner2", email: "owner2@test.com", password: "owner123", role: "owner" } })).data;
  S.owner2 = owner2;
  const created = await req("/api/turfs", { method: "POST", token: S.owner.token, body: { name: "Test Arena", location: "Gulshan, Dhaka", pricePerHour: 1000, sport: "football" } });
  assert.equal(created.status, 201);
  S.myTurf = created.data.turf;
  assert.equal((await req("/api/turfs", { method: "POST", token: S.owner.token, body: { name: "Bad", location: "L", pricePerHour: -5 } })).status, 400);
  assert.equal((await req("/api/turfs", { method: "POST", token: S.owner.token, body: { name: "Bad", location: "L", pricePerHour: 100, sport: "tennis" } })).status, 400);
  // other owner cannot edit/delete; owner can
  assert.equal((await req(`/api/turfs/${S.myTurf._id}`, { method: "PUT", token: owner2.token, body: { pricePerHour: 1 } })).status, 403);
  assert.equal((await req(`/api/turfs/${S.myTurf._id}`, { method: "DELETE", token: owner2.token })).status, 403);
  const upd = await req(`/api/turfs/${S.myTurf._id}`, { method: "PUT", token: S.owner.token, body: { pricePerHour: 1100 } });
  assert.equal(upd.data.turf.pricePerHour, 1100);
  assert.equal((await req(`/api/turfs/${S.myTurf._id}`, { method: "PUT", token: S.owner.token, body: { pricePerHour: "abc" } })).status, 400);
  assert.equal((await req("/api/turfs/not-an-id")).status, 404);
  assert.equal((await req("/api/turfs/mine", { token: S.player.token })).status, 403);
  const mine = await req("/api/turfs/mine", { token: S.owner.token });
  assert.ok(mine.data.turfs.length >= 5);
});

test("search / filter / sort / pagination (server-side)", async () => {
  const q = await req("/api/turfs?q=arena");
  assert.ok(q.data.turfs.every((t) => /arena/i.test(t.name)) && q.data.total >= 1);
  const loc = await req("/api/turfs?location=mirpur");
  assert.ok(loc.data.turfs.every((t) => /mirpur/i.test(t.location)));
  const sport = await req("/api/turfs?sport=cricket");
  assert.ok(sport.data.turfs.every((t) => t.sport === "cricket"));
  assert.equal((await req("/api/turfs?sport=tennis")).status, 400);
  const cheap = await req("/api/turfs?maxPrice=1300&sort=priceAsc");
  assert.ok(cheap.data.turfs.every((t) => t.pricePerHour <= 1300));
  const prices = cheap.data.turfs.map((t) => t.pricePerHour);
  assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
  const desc = await req("/api/turfs?sort=priceDesc&limit=50");
  const dp = desc.data.turfs.map((t) => t.pricePerHour);
  assert.deepEqual(dp, [...dp].sort((a, b) => b - a));
  const p1 = await req("/api/turfs?page=1&limit=2");
  const p2 = await req("/api/turfs?page=2&limit=2");
  assert.equal(p1.data.turfs.length, 2);
  assert.ok(p1.data.total >= 5 && p1.data.totalPages >= 3);
  assert.notEqual(p1.data.turfs[0]._id, p2.data.turfs[0]._id);
  // regex metacharacters are escaped, not a crash / wildcard
  assert.equal((await req("/api/turfs?q=" + encodeURIComponent(".*"))).data.total, 0);
  assert.equal((await req("/api/turfs?page=abc&limit=xyz")).status, 200);
});

test("booking validation, double-booking, adjacency, concurrency", async () => {
  const date = future(30);
  const book = (token, startTime, endTime, d = date) =>
    req("/api/bookings", { method: "POST", token, body: { turfId: S.myTurf._id, date: d, startTime, endTime } });
  assert.equal((await book(S.player.token, "11:00", "10:00")).status, 400);
  assert.equal((await book(S.player.token, "25:00", "26:00")).status, 400);
  assert.equal((await book(S.player.token, "10:00", "11:00", "2020-01-01")).status, 400);
  assert.equal((await book(S.player.token, "10:00", "11:00", "2030-02-30")).status, 400);
  const todayDhaka = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
  assert.equal((await book(S.player.token, "00:00", "01:00", todayDhaka)).status, 400); // past time today

  const b1 = await book(S.player.token, "10:00", "12:00");
  assert.equal(b1.status, 201, JSON.stringify(b1.data));
  assert.equal(b1.data.booking.totalPrice, 2200); // 2h x 1100, server-priced
  S.booking = b1.data.booking;

  const player2 = (await req("/api/auth/register", { method: "POST", body: { name: "P2", email: "p2@test.com", password: "player123" } })).data;
  S.player2 = player2;
  assert.equal((await book(player2.token, "11:00", "13:00")).status, 409); // overlap
  assert.equal((await book(player2.token, "09:00", "10:00")).status, 201); // adjacent before
  assert.equal((await book(player2.token, "12:00", "13:00")).status, 201); // adjacent after

  // simultaneous requests for the same slot: exactly one wins
  const raceDate = future(31);
  const results = await Promise.all(
    Array.from({ length: 6 }, () => book(S.player.token, "18:00", "19:00", raceDate)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 5);
});

test("booking read/update ownership + status flow enforcement", async () => {
  const id = S.booking._id;
  assert.equal((await req(`/api/bookings/${id}`, { token: S.player2.token })).status, 403);
  assert.equal((await req(`/api/bookings/${id}`, { token: S.owner.token })).status, 200);
  assert.equal((await req(`/api/bookings/${id}`, { method: "PUT", token: S.player2.token, body: { startTime: "14:00", endTime: "15:00" } })).status, 403);
  // owner cannot approve an unpaid (pending) booking; nobody sets "paid" manually
  assert.equal((await req(`/api/bookings/${id}/status`, { method: "PUT", token: S.owner.token, body: { status: "approved" } })).status, 409);
  assert.equal((await req(`/api/bookings/${id}/status`, { method: "PUT", token: S.owner.token, body: { status: "paid" } })).status, 400);
  assert.equal((await req(`/api/bookings/${id}/status`, { method: "PUT", token: S.player.token, body: { status: "approved" } })).status, 403);
  assert.equal((await req(`/api/bookings/${id}/status`, { method: "PUT", token: S.owner.token, body: { status: "bogus" } })).status, 400);
  // reschedule own pending booking (re-priced)
  const moved = await req(`/api/bookings/${id}`, { method: "PUT", token: S.player.token, body: { startTime: "14:00", endTime: "15:00" } });
  assert.equal(moved.status, 200);
  assert.equal(moved.data.booking.totalPrice, 1100);
  S.booking = moved.data.booking;
});

test("demo payment flow: checkout marks paid, ownership + double-pay blocked", async () => {
  const id = S.booking._id;
  assert.equal((await req("/api/payments/checkout", { method: "POST", token: S.player2.token, body: { bookingId: id } })).status, 403);
  const pay = await req("/api/payments/checkout", { method: "POST", token: S.player.token, body: { bookingId: id } });
  assert.equal(pay.status, 200);
  assert.equal(pay.data.mock, true);
  assert.equal(pay.data.booking.status, "paid");
  assert.equal(pay.data.booking.paymentStatus, "paid");
  assert.equal((await req("/api/payments/checkout", { method: "POST", token: S.player.token, body: { bookingId: id } })).status, 400);
  // paid booking can no longer be rescheduled
  assert.equal((await req(`/api/bookings/${id}`, { method: "PUT", token: S.player.token, body: { startTime: "16:00", endTime: "17:00" } })).status, 409);
  // webhook without Stripe configured -> 501, never marks anything
  assert.equal((await req("/api/payments/webhook", { method: "POST", body: {} })).status, 501);
});

test("owner approves then completes; cancelled frees the slot; delete rules", async () => {
  const id = S.booking._id;
  const approve = await req(`/api/bookings/${id}/status`, { method: "PUT", token: S.owner.token, body: { status: "approved" } });
  assert.equal(approve.data.booking.status, "approved");
  assert.equal((await req(`/api/bookings/${id}/status`, { method: "PUT", token: S.owner2.token, body: { status: "completed" } })).status, 403);
  const complete = await req(`/api/bookings/${id}/status`, { method: "PUT", token: S.owner.token, body: { status: "completed" } });
  assert.equal(complete.data.booking.status, "completed");
  assert.equal((await req(`/api/bookings/${id}/status`, { method: "PUT", token: S.player.token, body: { status: "cancelled" } })).status, 409);
  assert.equal((await req(`/api/bookings/${id}`, { method: "DELETE", token: S.player.token })).status, 409);

  // cancel frees slot for someone else, then owner of booking can delete it
  const date = future(32);
  const b = (await req("/api/bookings", { method: "POST", token: S.player.token, body: { turfId: S.myTurf._id, date, startTime: "10:00", endTime: "11:00" } })).data.booking;
  await req(`/api/bookings/${b._id}/status`, { method: "PUT", token: S.player.token, body: { status: "cancelled" } });
  const rebook = await req("/api/bookings", { method: "POST", token: S.player2.token, body: { turfId: S.myTurf._id, date, startTime: "10:00", endTime: "11:00" } });
  assert.equal(rebook.status, 201);
  assert.equal((await req(`/api/bookings/${b._id}`, { method: "DELETE", token: S.player.token })).status, 200);
  // turf with upcoming bookings cannot be deleted
  assert.equal((await req(`/api/turfs/${S.myTurf._id}`, { method: "DELETE", token: S.owner.token })).status, 409);
});

test("dashboard stats per role", async () => {
  const p = await req("/api/dashboard/stats", { token: S.player.token });
  assert.equal(p.data.role, "player");
  assert.ok(p.data.stats.totalBookings >= 2 && p.data.stats.totalSpent >= 1100);
  const o = await req("/api/dashboard/stats", { token: S.owner.token });
  assert.ok(o.data.stats.myTurfs >= 5 && o.data.stats.earnings >= 1100);
  const a = await req("/api/dashboard/stats", { token: S.admin.token });
  assert.ok(a.data.stats.users >= 5 && a.data.stats.revenue >= 1100);
  const adminStats = await req("/api/admin/stats", { token: S.admin.token });
  assert.equal(adminStats.data.stats.users, a.data.stats.users);
});

test("admin users: search, role change, block/unblock, self-protection", async () => {
  const users = await req("/api/admin/users?q=player2-or-p2", { token: S.admin.token });
  assert.equal(users.status, 200);
  const found = await req("/api/admin/users?q=p2@test.com", { token: S.admin.token });
  assert.equal(found.data.users.length, 1);
  assert.equal(found.data.users[0].passwordHash, undefined);
  const target = found.data.users[0];
  const promoted = await req(`/api/admin/users/${target.id}`, { method: "PUT", token: S.admin.token, body: { role: "owner" } });
  assert.equal(promoted.data.user.role, "owner");
  assert.equal((await req(`/api/admin/users/${target.id}`, { method: "PUT", token: S.admin.token, body: { role: "superuser" } })).status, 400);
  // block -> existing token stops working immediately, login blocked too
  await req(`/api/admin/users/${target.id}`, { method: "PUT", token: S.admin.token, body: { isBlocked: true } });
  assert.equal((await req("/api/auth/me", { token: S.player2.token })).status, 403);
  assert.equal((await req("/api/auth/login", { method: "POST", body: { email: "p2@test.com", password: "player123" } })).status, 403);
  await req(`/api/admin/users/${target.id}`, { method: "PUT", token: S.admin.token, body: { isBlocked: false, role: "player" } });
  assert.equal((await req("/api/auth/me", { token: S.player2.token })).status, 200);
  // admin cannot block/demote self
  assert.equal((await req(`/api/admin/users/${S.admin.user.id}`, { method: "PUT", token: S.admin.token, body: { isBlocked: true } })).status, 400);
  assert.equal((await req(`/api/admin/users/${S.admin.user.id}`, { method: "PUT", token: S.admin.token, body: { role: "player" } })).status, 400);
  const payments = await req("/api/admin/payments", { token: S.admin.token });
  assert.ok(payments.data.payments.length >= 1);
  assert.equal((await req("/api/admin/payments", { token: S.player.token })).status, 403);
});

test("stripe webhook: signed event marks paid, bad signature rejected", async () => {
  const date = future(33);
  const b = (await req("/api/bookings", { method: "POST", token: S.player.token, body: { turfId: S.myTurf._id, date, startTime: "10:00", endTime: "11:00" } })).data.booking;
  process.env.STRIPE_SECRET_KEY = "sk_test_offline_fake_key";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_offline_test_secret";
  try {
    const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);
    const payload = JSON.stringify({
      id: "evt_test", type: "checkout.session.completed",
      data: { object: { id: "cs_test_123", payment_status: "paid", amount_total: b.totalPrice * 100, currency: "bdt", metadata: { bookingId: b._id } } },
    });
    const bad = await fetch(base + "/api/payments/webhook", {
      method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": "t=1,v1=bad" }, body: payload,
    });
    assert.equal(bad.status, 400);
    const sig = stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
    const good = await fetch(base + "/api/payments/webhook", {
      method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": sig }, body: payload,
    });
    assert.equal(good.status, 200);
    const after = await req(`/api/bookings/${b._id}`, { token: S.player.token });
    assert.equal(after.data.booking.paymentStatus, "paid");
    assert.equal(after.data.booking.status, "paid");
    assert.equal(after.data.booking.paymentId, "cs_test_123");
  } finally {
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
  }
});
