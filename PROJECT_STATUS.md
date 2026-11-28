# PROJECT_STATUS – 19 DeliveryDesk

**Status:** complete except the limitations below.

## Links
- Repo: https://github.com/ArmanGrigoryan/deliverydesk (branch `main`)
- Live demo: https://deliverydesk-topaz.vercel.app (Vercel Hobby + Neon free Postgres)
- Demo logins (fake, password `demo1234`): `owner@deliverydesk.demo`, `dispatch@deliverydesk.demo`, `driver1@deliverydesk.demo` (Sam), `driver2@…` (Noor), `driver3@…` (Lars)

## Architecture
Same foundation as 01-18, new domain: Zone (fee, simulated centre), Driver (capacity, linked login), Delivery (token, addresses, simulated coordinates, window, position index), DeliveryEvent (history), Setting (depot, speed, buffers). Pure rules in `src/lib/rules.ts` (state machine, capacity, haversine, deterministic simulated points and 6-point route, ETA/window, lateness, completion rate); `src/lib/delivery.ts` is the service layer (server-side fee, per-driver advisory lock for capacity, guarded transitions, driver-scoped actions). CHECK constraints: driver required unless PENDING/CANCELLED, non-negative values, window order, capacity 1-20, zone lat/lon range.

## Simulation, honestly
All coordinates are derived from a hash of the address; the vehicle moves only on "Simulate next position". No GPS, no background tracking, no paid map API (Leaflet + OpenStreetMap tiles). The UI says so on the tracking page, the map and the driver view.

## Verified (actually run)
- `npx vitest run`: 28 passed (13 rules, 15 integration: creation/validation, 5 simultaneous assigns to a capacity-2 driver -> exactly 2, full journey with history, wrong driver refused, fail/return, cancel frees capacity, tracking view, stats, zone/driver setup).
- Playwright e2e locally: 8 passed (EN/NL/FR + SEO files + 404; login guard and driver blocked from dispatcher pages; customer request and tracking page with estimate; dispatcher assigns; driver on a 390px phone accepts, picks up, starts, is refused delivery before arrival, simulates 5 positions, delivers; customer and dispatcher see the same final state; map with a vehicle marker; owner-only zones).
- Playwright e2e against the production URL: 8 passed (the first run right after the redeploy failed once at the driver step, the rerun passed 8/8).
- `npm run build`, `npx tsc --noEmit`, `npx eslint src prisma` clean; `node scripts/check-i18n.mjs` ok (190 keys per language).

## Known limitations
- Simulated geography only; no real geocoding or routing; polling (6-10 s) instead of WebSockets; no SMS/email/push; no payments; no proof-of-delivery photo.
- Accessibility audit / Lighthouse not run; layouts not screenshot-reviewed.
- Demo and production share one Neon database; `npx prisma db seed` resets it.

## Next action
Project 20 (FieldOps).
