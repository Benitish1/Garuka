# Garuka: Transport Lost & Found

Built from `SRS Transport Lost & Found Mobile App.pdf` in the stages from SRS section 11.

| Stage | Scope | Status |
|---|---|---|
| 1 | Project setup and authentication (FR-1 to FR-5) | Done |
| 2 | Lost and found reports with offline support (FR-6 to FR-13) | Done |
| 3 | Matching engine, browse found items, light/dark mode (FR-16 to FR-20) | Done |
| 4 | Claims, verification, handover, chat, abuse reports (FR-21 to FR-28, FR-35) | Done |
| 5 | Notifications: push, SMS fallback, notifications screen (FR-17, FR-30, FR-31) | Done |
| 6 | Admin web dashboard, moderation, handover points, station inventory (FR-32 to FR-36, FR-39) | Done |
| + | Finishing: data saver (NFR-5), trust badge (FR-37), handover points screen (screen 11), S3 photo storage, production deployment with HTTPS and daily backups (NFR-9, NFR-14) | Done |

Not built, because the SRS puts them in later phases: image similarity matching (FR-19, Phase 2), automatic blur of
ID cards and screens (FR-15), thank-you tips by mobile money (FR-29, Phase 3), USSD/WhatsApp bot (Phase 3).

```
backend/   Node.js + Express + TypeScript REST API, PostgreSQL/PostGIS
mobile/    React Native (Expo SDK 58, Expo Router) app
infra/     Database init script
docker-compose.yml   Local PostGIS on port 5433
```

## Requirements

Node.js 22.13+ (Expo SDK 58 needs it), Docker Desktop, and the **Expo Go** app on an Android phone (or an emulator).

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
npm test          # 87 integration tests against the garuka_test database (the S3 one runs when `docker compose --profile s3 up -d` is running)
npm run typecheck
cd ../mobile
npm run typecheck
```

Manual check in the app:
1. Pick a language (English / Ikinyarwanda) and tap **Get started**.
2. Enter a number like `0780000000`, tap **Send code**, and enter the code shown.
3. Choose **Driver**; on Home, tap **Add vehicle details** and save a plate.
4. Open the profile icon (top right): change name and language, log out, log back in, delete the account.

Staff and admin accounts are not self-service (FR-2). Make the **first admin** after that person has signed in
once in the app: `npm run set-role -- 0780000000 admin` (in `backend/`). After that, admins give staff and admin
roles in the admin dashboard (**Users** → a user → **Change role**).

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

Manual check of stage 6 (admin tools):
1. Make yourself admin (see above), then open **http://localhost:4000/admin** in a browser on the computer.
   Sign in with the same phone number; the code is shown on the page in development.
2. **Dashboard:** totals, recovery rate, busiest routes and lost items by category. Change the period.
3. **Handover points:** add one (latitude/longitude, e.g. -1.9441, 30.0619; the **Map** link checks it on OpenStreetMap),
   edit it, untick **Active**: it disappears from the app's handover point list.
4. In the app, long-press a chat message or tap the flag on a claim to report it. In **Reports to review** it shows
   what was reported. Open the user, **Suspend** (optionally removing their open reports): that phone is signed out
   at once. **Lift suspension** undoes it. Then **Resolve** or **Dismiss** the report.
5. **Lost & found:** open a report, **Remove report**: it leaves matching and browsing, its open claims end, and the
   person who made it gets a notification. **Audit log** lists everything admins and staff did.
6. **Staff:** in **Users**, give someone the role **Station staff** with a station. In the app (log out and in again),
   Home shows **Station inventory**: tap **+** to log an item (the station is pre-filled), tap an item to mark it
   received or stored, or "Owner collected it at the desk". Items unclaimed for 60 days appear under **Unclaimed**
   with **Donate** / **Dispose of**. To try it without waiting, make an item old, from the project folder:
   `docker compose exec db psql -U garuka -c "UPDATE found_reports SET found_at = now() - interval '61 days' WHERE id = '<id>'"`
   (the id is in the admin dashboard). Staff get one notification about it at the next hourly check, or when the API restarts.

Manual check of the finishing work:
1. Home → **Handover points**: the list (tap **Near me** for nearest first), **Map** with every point, **Directions**
   opens the phone's map app, the phone number calls the desk.
2. Profile → **Data saver** on: item photos load as thumbnails; tap one to load it full size.
3. After a return is confirmed (stage 4 steps), the finder's Profile shows the **trust badge** with 1 returned, and an
   owner claiming another item from that finder sees the badge on the claim.

## Deploy to production

Everything runs with Docker on one Linux server (VPS) with a domain name. HTTPS certificates are automatic.
1. Point a domain (e.g. `api.garuka.rw`) at the server's IP address (DNS A record). Open ports 80 and 443.
2. On the server, get the code, then: `cp .env.production.example .env.production` and fill in every value
   (the file explains how to make the secrets; it is in `.gitignore`).
3. `docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build`
4. Check `https://<your domain>/health` shows `{"ok":true}`. Sign in once in the app, then make the first admin:
   `docker compose -f docker-compose.prod.yml exec api node dist/scripts/set-role.js <phone> admin`.
   The admin dashboard is at `https://<your domain>/admin`.
5. Build the app: in `mobile/eas.json`, replace `https://api.example.com` with your domain, then
   `eas build --profile preview --platform android` (an APK to share) or `--profile production` (for the Play Store).

What runs: PostgreSQL/PostGIS, the API, SeaweedFS (private S3-compatible photo storage), Caddy (HTTPS) and a backup job.
- **Backups (NFR-14):** a database dump every night in `./backups` on the server, kept 14 days (`BACKUP_KEEP_DAYS`).
  Copy that folder off the server regularly (e.g. to another machine or cloud storage). Restore with
  `docker compose -f docker-compose.prod.yml exec -T backup pg_restore --clean --if-exists -d garuka /backups/<file>.dump`.
  Photos live in the `s3data` Docker volume; back it up too, or use a managed service (Cloudflare R2, AWS S3) by
  changing the `S3_*` values and removing the `s3` service.
- **Updates:** get the new code, run the same `up -d --build` command. Database migrations apply automatically on start.
- The API refuses to start in production with development settings (console SMS, console push, photos on local disk).

## Finishing decisions

- **Photo storage (approved in stage 2):** `STORAGE=s3` works with any S3-compatible service. The production stack
  includes SeaweedFS because MinIO no longer publishes free Docker images. The bucket is private; photos are only
  served through the API's permission checks. The bucket is created on first start.
- **Data saver (NFR-5):** off by default; when on, only thumbnails (about 320 px) load until a photo is tapped.
- **Trust badge (FR-37):** shown in the finder's profile and to an owner on a claim for an item the finder still holds.
  It shows only the number of items returned, never who the finder is.
- **Handover points screen (screen 11):** list and OpenStreetMap map. Station names are passed to the map as data,
  never as HTML.
- **SMS gateway failures** now show "We could not send the SMS" instead of a generic error, and the person can ask
  again at once.
- **Create account / Log in:** separate screens, both confirmed with an SMS code (no password, as FR-1 says).
  Sign-up asks for a name. Logging in with a number that has no account offers to create one with the same code.
  The admin page only logs in existing accounts. The code is shown on screen only on a test server without real
  SMS (marked "TEST MODE ONLY"); a production server never sends it to the app.
- **Styled pop-ups:** the app uses its own themed dialogs instead of the plain system boxes; the admin dashboard has
  styled dialogs and drop-downs and a System / Light / Dark switch.
- **Reports waiting to send:** sending gives up after a time limit instead of hanging, the reason is shown, and
  **Send now** on Home tries again at once. A report whose photo was removed from the phone can be sent without it.
- **Line endings:** shell scripts are forced to LF (`.gitattributes`), since a Windows CRLF breaks them on Linux.

## Stage 6 decisions

- **Where (approved):** admins use a simple web dashboard served by the API at `/admin` (plain HTML and JavaScript,
  no build step, English and Kinyarwanda). Station staff use their inventory screen in the app (screen 14).
- **Scope (approved):** the Must items (FR-32, FR-35 review, FR-36) plus the Should items FR-33, FR-34 and FR-39.
- **Admin sign-in** uses the same phone + OTP login; only accounts with the admin role get in. The session lasts
  for the browser tab only. The page has a strict Content Security Policy, and text written by users is never
  inserted as HTML.
- **What admins see:** phone numbers partly hidden (search with the full number), never the owner's secret detail or
  the finder's check detail, and chat only for a reported message. Every admin and staff action goes to the audit log.
- **Removing a report** keeps it on record with status **Removed** and the reason. It leaves matching and browsing,
  its suggested matches and open claims end, and the people involved are told. The owner cannot reopen it.
- **Suspending a user** signs them out everywhere at once, stops their notifications, ends their open claims, and can
  also remove their open reports. It can be lifted. Admins cannot suspend or demote themselves.
- **Closing a report to review** closes every report about the same message, claim, user or report together.
- **Busiest routes** group the route text without case or extra spaces ("Nyabugogo - Remera" and "nyabugogo  -  remera"
  count together). Route names typed very differently still count apart; a fixed route list could fix that later.
- **Recovery rate** = lost reports in the period that ended **Returned**, divided by all lost reports in the period.
- **Station inventory (FR-33):** received → stored → returned at the desk. An item with an **approved in-app claim** is
  handed over with the owner's code in the claim instead, so both reports close properly. Items logged by staff at
  their own station start as **received** (FR-14; there is no barcode scanning).
- **Unclaimed items (FR-34):** after `UNCLAIMED_DAYS` (default 60, in `backend/.env`) an item at a station with no
  open claim can be **donated** or **disposed of**. Staff are told once per item batch.
- **Deactivated handover points** disappear from the app; items already there stay in that station's inventory.
- **Photo access tightened:** staff now see photos only of items at their own station (before, any staff account
  could open any photo).
- Kinyarwanda texts in the dashboard and app are drafts and need review by a native speaker.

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
