# DeliveryDesk

A demo local-delivery dispatch system: customers request a delivery and follow it on a private tracking page with a map, dispatchers assign drivers and watch a live map, and drivers use a mobile view to run each job.

All businesses and data are fictional. Nothing is charged and no email is sent. **All map coordinates are simulated** (a deterministic hash of the address around the zone centre) and the vehicle moves only when the driver presses "Simulate next position". There is **no GPS and no background tracking** of anyone.

## Features

**Customer**
- Request form (EN/NL/FR): name, email, pickup and delivery address, zone (fee shown), note for the driver. The fee is computed on the server.
- Private tracking page (`/{lang}/track/{token}`): status steps, estimated delivery window (distance + pickup buffer, explained as an estimate), driver name, history, recipient when delivered, and a Leaflet/OpenStreetMap map with pickup (P), delivery address (D) and the vehicle (V, only while on the way). Refreshes itself every few seconds.
- SEO: only the home and privacy pages are indexed; tracking, driver, admin and login are `noindex` and disallowed in `robots.txt`.

**Dispatcher and admin (`/{lang}/admin`, roles OWNER / STAFF)**
- Dashboard: active, pending, late, completion rate, delivered, failed, driver workload bars.
- Deliveries: filter by status, create a phone order, detail page with assign form, actions on the driver's behalf, map and full history.
- Live map of all open deliveries with the simulated vehicle positions.
- Owner only: drivers (capacity, active), zones (fee, active), activity log.

**Driver (`/{lang}/driver`, role DRIVER)**
- Mobile view with big buttons: accept → picked up → start driving → simulate next position (6 points) → delivered (recipient name) or failed (reason) → returned.
- A driver only sees and changes their own jobs.

## Rules (tested)
- State machine: PENDING → ASSIGNED → ACCEPTED → PICKED_UP → IN_TRANSIT → DELIVERED, or FAILED → RETURNED; cancelling until accepted. No skipping, no going back.
- Capacity: 5 simultaneous assigns to a driver with capacity 2 give exactly 2 successes (per-driver advisory lock); reassigning is allowed until the driver accepts.
- Delivering requires the recipient's name and the vehicle at the last simulated position, otherwise `NOT_ARRIVED`.
- Estimate window and "late" come from stored times; database CHECK constraints back the key rules.

## Stack
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · PostgreSQL + Prisma 7 · Auth.js v5 · Zod · Leaflet + OpenStreetMap · Vitest · Playwright. Dictionary i18n with a key-parity check.

## Run locally
```bash
npm install
cp .env.example .env        # fill in DATABASE_URL, DIRECT_URL, AUTH_SECRET
npx prisma migrate deploy
npx prisma db seed          # demo data; also resets it
npm run dev
```
Demo logins (fake, password `demo1234`): `owner@deliverydesk.demo`, `dispatch@deliverydesk.demo`, `driver1@deliverydesk.demo` (Sam), `driver2@…` (Noor), `driver3@…` (Lars).

## Tests
```bash
npx vitest run              # 13 rule unit tests + 15 integration tests (use the configured database)
npm run build && npx playwright test
BASE_URL=https://your-deployment.vercel.app npx playwright test
node scripts/check-i18n.mjs
```

## Deploy
Vercel (Hobby) + Neon (free Postgres). Set `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `AUTH_TRUST_HOST=true`, `NEXT_PUBLIC_SITE_URL`.

## Limitations
Simulated coordinates and movement only; no routing or real geocoding; polling instead of WebSockets; no SMS/email/push; no payments or proof-of-delivery photo.
