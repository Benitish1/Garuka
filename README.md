# Garuka: Transport Lost & Found

Built from `SRS Transport Lost & Found Mobile App.pdf` in the stages from SRS section 11.

| Stage | Scope | Status |
|---|---|---|
| 1 | Project setup and authentication (FR-1 to FR-5) | Done |
| 2 | Lost and found reports with offline support (FR-6 to FR-13) | Done |
| 3 | Matching engine, browse found items, light/dark mode (FR-16 to FR-20) | Done |
| 4 | Claims, verification, handover, chat, abuse reports (FR-21 to FR-28, FR-35) | Done |
| 5 | Notifications: push, SMS fallback, notifications screen (FR-17, FR-30, FR-31) | Done |
| 6 | Admin tools | Next |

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
npm test          # 73 integration tests against the garuka_test database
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

Manual check of stage 5 (notifications). In development `PUSH_PROVIDER=console` and `SMS_PROVIDER=console`:
nothing is really sent, each notification is printed in the API terminal as `[PUSH to …]` or `[SMS to …]`.
1. Repeat steps 1 to 6 of stage 4. At each step, watch the API terminal: the other person gets a notification
   (a possible match, a new claim, a question, an answer, approval, a handover point, a message, the item returned).
   In Expo Go there is no push, so each one is printed as an SMS: this is the SMS fallback (FR-31).
2. Tap the **bell** on Home: the red badge counts unread notifications. Tap one: it opens the claim, chat or matches.
   **Mark all read** clears the badge. The screen also says that updates come by SMS because push is not available.
3. Send several chat messages quickly: only the first one makes an SMS (at most one per claim per hour), all show in the app.

### Real push on a phone (needs a development build)

Expo Go cannot receive push on Android, so real push needs a development build of the app once. All free:
1. Create an account on expo.dev. In `mobile/`, run `eas init` (from `npm i -g eas-cli`). It adds
   `extra.eas.projectId` to `app.json`.
2. In the Firebase console, create a project and add an Android app with package `com.garuka.app`.
   Download `google-services.json` into `mobile/` and add `"googleServicesFile": "./google-services.json"`
   under `expo.android` in `app.json`.
3. Firebase → Project settings → Service accounts → **Generate new private key**. Upload that file to Expo with
   `eas credentials` → Android → Google Service Account → FCM V1. Do not commit the key (it is in `.gitignore`).
4. In `mobile/`: `node node_modules/expo/bin/cli install expo-dev-client`, then
   `eas build --profile development --platform android`. Install the APK it gives you, then `npm start` as usual.
5. In `backend/.env` set `PUSH_PROVIDER=expo` and restart the API. Sign in on the phone and allow notifications.

If `eas` fails because of the `&` in the folder name, rename the folder to `Lost-Found`.

## Stage 5 decisions

- **Push goes through Expo Push Service** (approved), which delivers to Firebase Cloud Messaging on Android
  (SRS 7.1) and to Apple's service on iOS. The server needs no Firebase SDK.
- **SMS fallback (FR-31)** is used when a person has no phone registered for push, has turned notifications off,
  or their push token is dead (app uninstalled). Only important updates go by SMS (approved): new matches, claim
  updates and handover reminders. Chat sends at most **one "new message" SMS per claim per hour**, never the text.
  A person who has push but no data at that moment gets the push when they are back online (FCM keeps it).
- **Privacy:** push and SMS texts never name the item, the other person or a message's content, because anyone
  holding the phone can read them. The details are in the app, behind sign-in.
- **Top 5 matches (FR-17, SRS 7.5):** for each lost report, only the 5 best matches are announced, in one
  notification per run ("3 possible matches…"). A match is announced once, even if the report is edited later.
  Matches that existed before this stage were marked as already announced, so nobody gets a flood of old ones.
- **Handover reminders (FR-30):** when an approved claim is not handed over, both sides are reminded every 24 hours,
  at most 3 times.
- **Delivery is reliable without a job queue:** every notification is saved first (it is also the in-app list), then
  a worker sends it right away and retries failed sends with growing gaps, up to 5 times. Several API servers can
  run together without sending twice. This replaces BullMQ for now, like the matching sweep.
- **Kept 90 days**, then deleted (NFR-12). Deleting an account deletes its notifications and push tokens.
- **On log-out** the phone's push token is removed, so the next person using that phone gets nothing meant for you.
- **Station items:** claims on items left at a handover point notify all staff of that station.
- Kinyarwanda notification texts are drafts and need review by a native speaker.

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
- **Not yet:** image similarity (FR-19) is a "Should" item for Phase 2. Push/SMS alerts for new matches were added in stage 5.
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
