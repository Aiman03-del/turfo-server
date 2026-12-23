# Turfo — Turf / Court Booking

**Problem:** Booking a turf in Dhaka usually means phone calls, Facebook messages,
and double-booked slots. Turfo lets players see real turfs, book an exact time
slot, and pay online — while owners manage their grounds and approvals, and an
admin supervises users and payments.

**Roles (one line):** Player books & pays · Owner lists turfs & approves bookings · Admin manages users, roles, blocking and payments.

## Features

- **Roles & dashboards** — player / owner / admin, each lands on its own dashboard
  with real database stats (bookings, spending / turfs, earnings / users, revenue).
  Admin can view all users, change a user's role, and block/unblock a user.
- **Auth** — email/password (bcrypt-hashed) + Google login. Server issues a JWT;
  `verifyToken` middleware checks it on every private API, and `requireRole`
  middleware blocks APIs outside a user's role even with a valid token.
  Private pages redirect to login and return to the intended page after (`?next=`).
  All secrets live in environment variables.
- **CRUD** — full create/read/update/delete on **turfs** and **bookings**, with
  server-side ownership checks (you can only edit/delete your own data).
  Turf listing supports server-side **search, filter, sort and pagination**.
  Validation runs on both client (required fields) and server.
- **Booking & payment** — browse → details → book slot → pay (Stripe Checkout in
  test/sandbox mode, verified server-side via webhook signature) → owner approves
  → completed. Status flow: `pending → paid → approved → completed` (or `cancelled`).
  **Business rule:** the server rejects overlapping bookings for the same turf and
  date, so double booking is impossible even if the browser is bypassed.
  Players see booking history with payment status; admin sees all payments.
- **UI** — responsive (mobile/tablet/desktop), with loading, empty and error states.

## Tech stack

- **Client:** Next.js (App Router, JavaScript), Tailwind CSS v4, Framer Motion, Lenis, Lucide icons, TanStack Query, React Hook Form + Zod
- **Server:** Node.js + Express
- **Database:** MongoDB with Mongoose
- **Auth:** JWT (`jsonwebtoken`) + bcrypt + Google Identity Services
- **Payment:** Stripe Checkout (sandbox/test keys), verified server-side

## Where is the token stored, and why?

The JWT is stored in the browser's **localStorage** (`turfo_token`) and sent as
`Authorization: Bearer <token>`. Why: the client (Next.js) and server (Express) are
deployed on different domains, and localStorage keeps the flow simple and visible
for learning — you can open DevTools and see the token. The trade-off: localStorage
is readable by JavaScript, so an XSS bug could steal it. In a production banking-grade
app I would switch to an **httpOnly cookie** (JavaScript cannot read it) plus CSRF
protection. The server never trusts the token's claims for role — it re-reads the
user from MongoDB on every request, so role changes and blocking apply immediately.

## One design decision

**Booking times are stored as `"HH:MM"` strings with a separate `date` string**,
instead of full Date objects. Turf slots are always same-day, so overlap checking
becomes simple number comparison (`start < otherEnd && end > otherStart`) that a
beginner can read and debug. The trade-off is no timezone handling — acceptable
because all turfs are in one country/timezone.

## Run locally

```bash
# 1) Server
cd server
cp .env.example .env        # set MONGODB_URI + JWT_SECRET
npm install
npm run seed                # demo users + sample turfs
npm run dev                 # http://localhost:5000

# 2) Client (new terminal)
cd client
cp .env.local.example .env.local
npm install
npm run dev                 # http://localhost:3000
```

### Demo logins (seeded on the live database)

| Role   | Email               | Password  |
|--------|---------------------|-----------|
| Admin  | admin@turfo.com  | admin123  |
| Owner  | owner@turfo.com  | owner123  |
| Player | player@turfo.com | player123 |

## Google login & Stripe (configured on the live deployment)

- **Google:** the live deployment has an OAuth client configured
  (`GOOGLE_CLIENT_ID` on the server, `NEXT_PUBLIC_GOOGLE_CLIENT_ID` on the
  client); the server verifies the ID token before issuing our JWT. For local
  setup, create your own OAuth client in Google Cloud Console and add
  `http://localhost:3000` (and your deployed origin) as authorized JavaScript
  origins.
- **Stripe:** the live server uses Stripe **test/sandbox** keys; checkout
  redirects to Stripe and bookings are marked paid only after server-side
  verification (webhook signature / session retrieval). Test card:
  `4242 4242 4242 4242`, any future expiry and CVC — no real charge.

## Live links & repos

- Live client: https://turfo.pages.dev
- Live server: https://turfo-server.onrender.com (health check: https://turfo-server.onrender.com/api/health)
- Demo logins: admin@turfo.com / admin123 · owner@turfo.com / owner123 · player@turfo.com / player123

> **Note on cold start:** the server runs on Render's free tier, which sleeps
> after a period of inactivity. The first request after sleeping can take
> roughly 30–60 seconds to wake the server (the site shows a loading state
> meanwhile); after that, responses are fast. This is expected free-tier
> behaviour, not a bug.

- GitHub client repo: https://github.com/Aiman03-del/turfo-client
- GitHub server repo: https://github.com/Aiman03-del/turfo-server

## Project structure

```
ph-task/
├── client/                  # Next.js
│   ├── app/                 # pages: home, login, register, turfs/detail,
│   │                        # dashboard, my-bookings, my-turfs, admin
│   ├── components/          # Navbar, GoogleButton
│   └── lib/api.js           # fetch wrapper + token storage
└── server/                  # Express
    └── src/
        ├── models/          # User, Turf, Booking
        ├── middleware/      # verifyToken, requireRole
        ├── routes/          # auth, turfs, bookings, payments, admin, dashboard
        └── seed.js          # demo data
```
