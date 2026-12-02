# Garuka: Transport Lost & Found

Built from `SRS Transport Lost & Found Mobile App.pdf` in the stages from SRS section 11.

| Stage | Scope | Status |
|---|---|---|
| 1 | Project setup and authentication (FR-1 to FR-5) | Done |
| 2 | Lost and found reports with offline support (FR-6 to FR-13) | Done |
| 3 | Matching engine | Next |
| 4 | Claims, verification, handover | |
| 5 | Notifications (push + SMS) | |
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
npm test          # 33 integration tests against the garuka_test database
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
