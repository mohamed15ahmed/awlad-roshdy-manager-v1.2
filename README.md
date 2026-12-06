# Awlad Roshdy Manager | أولاد رشدي — v1.2.0

A mobile-first, installable, **offline-first** PWA for archiving supplier companies and
invoices. Plain HTML/CSS/JS — no framework, no build step, no CDNs, no tracking.

## What this version is (and is not)

**Local-first, single-device.** All data (companies, invoices, invoice photos/PDFs) lives in
the browser's IndexedDB on the device. There is **no server and no cloud sync** in this
version, so:

- Protection against losing the phone / clearing app data = **backups** (built in, see below).
- Each device has its own separate data. Use ONE main device; use backup/import to move data.
- Cloud sync (Firebase) is scaffolded (`js/sync.js`, `js/firebase-init.js`, `firebase/*.rules`)
  but intentionally **not enabled** — it must be built and tested against a real Firebase
  project owned by the business before any real data touches it.

## Running / deploying

Any static host works. For GitHub Pages: upload the **contents** of this folder to the repo root
(index.html must be at the top level), enable Pages (Deploy from branch → main → /root).
Open the app from the same URL every time — data is tied to the URL.

Local test: `python3 -m http.server 8080` → http://localhost:8080

### Updating an installed app
Upload the new files over the old ones (same paths). Installed phones pick the update up on the
next 1–2 times the app is opened (a toast says "تم تحديث التطبيق"). Check *Settings → About* for
the version number. Bump `CACHE_VERSION` in `service-worker.js` on every release.

## Data safety features

- **Backups** (Settings → النسخ الاحتياطي): one tap builds a standard `.zip` containing
  `data.json` + the real invoice images/PDFs organised by company folder. Save/share it
  (Google Drive, WhatsApp…) from the share sheet, or download it. A backup only counts as done
  after it was actually saved/shared. The dashboard reminds the owner when no backup exists or
  the last one is 7+ days old with newer changes.
- **Restore/import** merges (never wipes): a record is replaced only by a *newer* version of
  itself. Imports are validated: IDs, numbers, text length, file type **and magic bytes** are
  checked, so a tampered backup cannot inject scripts, disguised executables or path tricks.
- **Persistent storage** is requested so the browser doesn't evict the data under storage pressure.
  On iPhone, install to the Home Screen (Safari clears website data of un-installed sites).
- **Photos are compressed** (long side ≤ 2000 px, JPEG) — typically 10–20× smaller; small images
  and PDFs are stored untouched. If compression fails the original is kept.
- **Trash**: deleting a company moves its invoices to Trash with it; restoring brings them back.
  Nothing is auto-deleted; permanent delete needs confirmation and states how many invoices go.

## Security

- Passwords: PBKDF2-SHA256 (210,000 iterations, random salt); never stored in plain text.
- **Recovery key** (shown once at setup; only its salted hash is stored) is the only way back in
  after a forgotten password. Using it rotates the key. Without it, a forgotten password means
  clearing app data = losing data not yet backed up.
- **Email-code password reset (optional, off by default).** "نسيت كلمة المرور؟" can email a
  6-digit code to the registered address. Email needs a server, so this uses a free Google Apps
  Script in `email-reset/` running on the owner's own Gmail (setup: `email-reset/SETUP-AR.md`, then paste
  the URL in `js/reset-config.js`). The script only emails addresses in its own `ALLOWED_EMAILS`, codes
  expire in 10 min, are single-use, stored only as salted hashes, 5 attempts per code, max 3 codes/hour.
  The app cannot reset a password without a server-verified code. The recovery key keeps working
  either way. Honest limit: like everything in this device-local app, a determined person with
  devtools on an unlocked phone could bypass app-level checks — this protects against casual access.
- Login lockout with exponential back-off, persisted (restarting the app doesn't reset it).
- **Auto-lock** after inactivity (default 15 min; Settings → الأمان): closes the session and
  clears the screen.
- File uploads: extension + MIME + magic-byte check, size cap, safe generated names.
- All dynamic UI is built with `textContent`/DOM APIs (see `h()` in `js/utils.js`); strict CSP
  (`script-src 'self'`, no inline scripts/eval, no third-party origins).
- Honest limits: data is not encrypted at rest on the device; someone with the unlocked phone
  and technical skill can read browser storage. Keep the phone locked. Auto-lock/password
  protect the app UI, not the device's storage.
- Set `frame-ancestors`/`X-Frame-Options` as real HTTP headers if you host somewhere that allows
  it (GitHub Pages doesn't); `<meta>` CSP ignores them.
- `js/vendor/fflate.js` is the MIT-licensed fflate ZIP library (bundled locally, license alongside).

## Structure

```
index.html · manifest.webmanifest · service-worker.js · offline.html
css/styles.css · fonts/ (self-hosted Cairo) · icons/
js/app.js          bootstrap, router, auto-lock, persistence request
js/db.js           IndexedDB schema (brief §29)
js/auth.js         admin account, recovery key, auto-lock setting
js/security.js     hashing, file validation, safe names, lockout
js/images.js       photo compression
js/backup.js       ZIP export / validated merge import / backup status
js/companies.js · invoices.js   CRUD (+ cascade trash, purge)
js/email-reset.js · reset-config.js   optional email reset client
js/sync.js · firebase-init.js   cloud scaffold (disabled)
js/screens/*       one file per screen group
js/vendor/fflate.js
email-reset/       Google Apps Script (Code.gs) + Arabic setup guide for email reset
firebase/          rules + config template for the future cloud phase
```

## Known limits / next phase

- No cloud sync / multi-device (needs Firebase phase, tested against a real project).
- No OCR / AI assistant / voice notes (brief §49 "later").
- The Google Apps Script service was verified against a faithful local simulation of its logic, not on
  Google's servers: after deploying, use Settings → "فحص الخدمة" and do one real reset to confirm.
- Not verified on real iOS Safari/WebKit in development (only Chromium device emulation:
  iPhone 13 and Pixel 5 profiles). Test on a real iPhone before handing over to an iPhone user.
- Backups of very large archives are limited by the phone's memory; use "بيانات فقط" or back up
  regularly so each file stays modest.
- The session ends when the app is fully closed (re-login each launch) — by design.
