# Garuka: Transport Lost & Found

Built from `SRS Transport Lost & Found Mobile App.pdf` in the stages from SRS section 11.

| Stage | Scope | Status |
|---|---|---|
| 1 | Project setup and authentication (FR-1 to FR-5) | Done |
| 2 | Lost and found reports with offline support (FR-6 to FR-13) | Done |
| 3 | Matching engine, browse found items, light/dark mode (FR-16 to FR-20) | Done |
| 4 | Claims, verification, handover, chat, abuse reports (FR-21 to FR-28, FR-35) | Done |
| 5 | Notifications (push + SMS) | Next |
| 6 | Admin tools | |

```
backend/   Node.js + Express + TypeScript REST API, PostgreSQL/PostGIS
mobile/    React Native (Expo SDK 58, Expo Router) app
infra/     Database init script
docker-compose.yml   Local PostGIS on port 5433
```

## Requirements

Node.js 20.11+, Docker Desktop, and the **Expo Go** app on an Android phone (or an emulator).

> **Folder name note:** npm's Windows shims break when the path contains `&` (as in `Lost&Found`),
> so `npx ...` fails here. The npm scripts below call the tools through `node` and work fine.
> Renaming the folder to `Lost-Found` removes the problem entirely.

## Run it

```powershell
# 1. Database (once per boot)
docker compose up -d

# 2. API: first time only, copy the env file and generate secrets
cd backend
copy .env.example .env      # then fill the three 64-hex secrets, see the comment in the file
npm install
npm run dev                 # http://localhost:4000, applies migrations automatically
npm run seed:stations       # once: adds 5 SAMPLE handover points for testing

# 3. App, in a second terminal
cd mobile
npm install
npm start                   # scan the QR code with Expo Go
```

The phone must be on the same Wi-Fi as the computer. The app finds the API at the dev
server's LAN address on port 4000. If the phone cannot reach it, allow Node.js through
Windows Firewall for private networks, or set `EXPO_PUBLIC_API_URL` in `mobile/.env`.

In development `SMS_PROVIDER=console`: no SMS is sent. The code is printed in the API terminal
and shown on the code screen. For real SMS set `SMS_PROVIDER=africastalking` and the `AT_*` values.

## Test it

```powershell
cd backend
npm test          # 60 integration tests against the garuka_test database
npm run typecheck
cd ../mobile
npm run typecheck
```

Manual check in the app:
1. Pick a language (English / Ikinyarwanda) and tap **Get started**.
2. Enter a number like `0780000000`, tap **Send code**, and enter the code shown.
3. Choose **Driver**; on Home, tap **Add vehicle details** and save a plate.
4. Open the profile icon (top right): change name and language, log out, log back in, delete the account.

Staff and admin accounts are not self-service (FR-2). After the person has signed in once:
`npm run set-role -- 0780000000 admin` (in `backend/`).

Manual check of stage 2 (reports):
1. Home → **I lost something**: pick a category, add a photo, fill the trip (transport, day, time, route), optionally a secret detail, **Send report**.
2. Home → **I found something**: photo, category, where/when (drivers get their vehicle pre-filled), where the item is now (I have it / handover point).
3. **Offline test:** turn on airplane mode, create a report. It shows **Waiting to send**. Turn internet back on: it sends by itself within about a minute (or when you reopen the app).
4. Tap a sent report to see it, close it, or (found items) record that you left it at a handover point.

Manual check of stage 3 (matching):
1. Sign in on two phones (or log out and in with two numbers). As user A, report a lost **umbrella** on a **bus**, today, route "Nyabugogo to Remera", colour red.
2. As user B, report a found **umbrella**, bus, today, similar route, colour red.
3. As user A, Home shows **1 possible match** on the lost report. Tap it: the match shows strength, % and reasons. **Not mine** hides it for good.
4. Home → **Browse found items**: filter by category, period, area or near me.
5. Profile → **Appearance**: Phone setting / Light / Dark.

Manual check of stage 4 (claims), with an owner phone A and a finder phone B:
1. A reports a lost phone with a secret detail ("lock screen is a red car"). B reports a found phone with the same details.
2. A opens the match and taps **This is mine**.
3. B: Home → **Claims** → the claim shows what A reported, including the secret detail. B asks a question (or picks a suggested one).
4. A answers. B taps **Correct** → the claim is approved. (3 times **Not correct** locks it.)
5. A sees a **6-digit handover code**. One side proposes a handover point, the other accepts. Try **Chat** and **Share my phone number** on both sides.
6. B enters A's code → **Confirm handover** (or A taps **I received my item**). Both reports now show **Returned**.

## Stage 4 decisions

- **A claim is linked to the owner's lost report** of the same category, because that report holds the secret detail. Someone who sees an item but never reported a loss is asked to report it first.
- **The finder (or station staff) judges the answers** and also sees the owner's secret detail, written before the owner saw the item, to compare with the real item (FR-22). The app enforces the rules: no approval without an answer marked correct, 3 wrong answers lock the claim and flag it for admin review (FR-23).
- **Items at a handover point** are verified and handed over by staff of that station.
- **Chat opens only after approval**, so the owner cannot fish for hints before answering.
- **Phone numbers** are shared only between owner and finder and only when both switch it on (FR-26, NFR-11). For items at a station, the station's contact is used. Real call masking (proxy numbers) needs a telephony provider and is not included; the in-app chat covers FR-26 without exposing numbers.
- **Handover code (FR-28):** 6 digits, shown only to the owner. The finder/staff enter it to confirm; the owner can also confirm receipt (FR-27). Returning marks both reports **Returned**, closes other claims on the item, and adds 1 to the finder's trust score (FR-37).
- **Limits (FR-38):** 5 claims per day per user, 20 chat messages per minute.
- **Abuse reports (FR-35):** flag icon on a claim, long-press a chat message. Admins review them in stage 6.

## Stage 3 decisions

- **Score (SRS 7.5), out of 100:** time 25 (full within 24 h, zero at 14 days), place 25 (full within 1 km, zero at 20 km; route text when no map point, max 20), same plate or bus line 20, same transport 5, colour 10, description similarity 15. The category must be the same.
- **Threshold:** matches of 40+ are kept; 70+ is shown as a **strong** match. These numbers are easy to tune in `backend/src/lib/matching.ts`.
- **When it runs:** right after a report is created or edited (so acceptance criterion 3, "within 1 minute", is met at once), plus a catch-up sweep every 2 minutes. This replaces a Redis job queue (BullMQ) for now; it can be moved to a queue when traffic grows.
- **Owner sees only the public view** of a matched item. Details come after a verified claim (stage 4).
- **Dismissed matches never come back** (FR-20), even if a report is edited.
- **Not yet:** image similarity (FR-19) is a "Should" item for Phase 2. Push/SMS alerts for new matches come in stage 5; for now matches show in the app.
- **Light/dark mode:** Profile → Appearance. Default follows the phone.

## Stage 2 decisions

- **Offline (FR-10, NFR-4):** every report is saved on the phone first (SQLite outbox) and sent when there is internet, with retry. Each report gets an ID on the phone, so a re-send never creates a duplicate. Secret details wait in the phone's secure storage, not in the database file.
- **Photos (NFR-3, NFR-5):** compressed on the phone to about 1024 px (plus a 320 px thumbnail) before upload. Stored in `backend/uploads/` in development; S3-compatible storage at deployment (approved).
- **Privacy of found items (FR-13):** the public view shows only category, general area, day, photo and handover point. Description, brand, plate, exact location (rounded to about 1 km) and the finder are hidden. **Photos of phones, IDs and wallets are never shown publicly** because they can show screens or ID numbers.
- **Approximate time (FR-7):** day + time-of-day chips (Morning, Midday, …) instead of a calendar, for speed and low literacy.
- **Spam limits (FR-38):** 10 reports per hour and 30 per day per user; 40 photo uploads per hour.
- **Account deletion (approved):** lost reports and their photos are deleted; found reports stay but without the finder.
- **Hidden detail for finders:** optional private note (e.g. a name inside a bag) the finder can later use to check a claim (FR-22).

## Stage 1 decisions

- **Phone numbers** are stored AES-256-GCM encrypted, with a keyed hash for lookup (NFR-10). Local numbers default to country code `250`; change with `DEFAULT_COUNTRY_CODE`.
- **OTP**: 6 digits, valid 5 minutes, 5 wrong tries max, 60 s resend cooldown, 5 codes per hour per number, plus a per-IP limit.
- **Sessions**: 15-minute access token, 30-day refresh token, rotated on every use; reusing an old refresh token revokes the whole session (NFR-13).
- **Second language**: Kinyarwanda. The translations were written by the developer (AI) and **need review by a native speaker**. Add a language: copy `mobile/src/i18n/locales/en.json`, register it in `mobile/src/i18n/index.ts` and in `SUPPORTED_LANGUAGES` in `backend/src/routes/me.ts`.
- **Account deletion** removes the user, vehicle and sessions. When reports exist (stage 2) we need to decide what happens to them; see open questions.
