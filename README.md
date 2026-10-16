# Life Track

Web-based health monitoring platform. Express + Prisma (SQLite in dev, PostgreSQL in production) backend, vanilla JS + Bootstrap 5 frontend served from `/client`.

> Life Track is a student project and **not a medical device**. Readings are simulated or typed in by hand, and the normal/elevated/critical ranges are simplified.

## Run it (first time)

```bash
cd server
cp .env.example .env        # then set JWT_SECRET to any long random string
npm install
npx prisma migrate dev --name init
npm run db:seed             # demo@lifetrack.app / Demo12345, admin@lifetrack.app / Admin12345
npm run dev
```

Open http://localhost:3000. API health check: http://localhost:3000/api/v1/health

## Tests

```bash
npm test
```

Uses a separate `test.db`, so it never touches your dev data.

## Auth endpoints (Sprint 1)

| Method | Route | What |
|---|---|---|
| POST | /api/v1/auth/register | email, password (8+), fullName, optional dob. Logs in immediately, no email verification |
| POST | /api/v1/auth/login | email, password |
| POST | /api/v1/auth/demo | creates a throwaway demo user with 30 days of sample data |
| POST | /api/v1/auth/logout | clears cookie (204) |
| GET | /api/v1/auth/me | current user + profile (needs cookie) |

Errors always look like `{ "error": { "code", "message", "details" } }`.

## Readings endpoints (Sprints 2 and 3)

| Method | Route | What |
|---|---|---|
| POST | /api/v1/readings | save a reading (validated against limits, auto-classified) |
| GET | /api/v1/readings | log. Filters: `metric`, `status`, `from`, `to` (YYYY-MM-DD), `page`, `pageSize`, `deleted=1` for the trash |
| GET | /api/v1/readings/latest | newest reading per metric |
| GET | /api/v1/readings/stats | chart data + KPIs. `metric` + `range=day\|week\|month`, or `from` + `to`. Pass `tz` (browser offset) |
| GET | /api/v1/readings/export | `format=csv\|json`, same filters as the log |
| PATCH | /api/v1/readings/:id | edit value/note. Old value goes to `ReadingAudit` |
| DELETE | /api/v1/readings/:id | soft delete (204) |
| POST | /api/v1/readings/:id/restore | undo a delete |

## Contacts, SOS, profile, reports (Sprint 4)

| Method | Route | What |
|---|---|---|
| GET/POST | /api/v1/contacts | list / add (max 5; name, phone required) |
| PUT/DELETE | /api/v1/contacts/:id | edit (full replace) / remove |
| POST | /api/v1/alerts/sos | simulated emergency alert. 409 if no contacts, 429 during the 5 minute cooldown. Optional `latitude`, `longitude` |
| GET | /api/v1/alerts | the outbox (last 20). Message, vitals snapshot and recipients are stored in `Alert.message` and the JSON in `Alert.vitals` |
| GET/PUT | /api/v1/profile | patient details used in reports |
| POST | /api/v1/reports | `from`, `to`, `metrics[]`, optional `notes`. Saves a snapshot |
| GET | /api/v1/reports, /reports/:id | saved reports |

SOS is a simulation: nothing is sent to anyone. To make it real later, plug an SMS/email provider into `routes/alerts.js` where the alert is created.

## Account activity (Sprint 5)

| Method | Route | What |
|---|---|---|
| GET | /api/v1/activity | the signed-in user's last 50 audit events (login, export, report, SOS). Shown on the Reports screen, and the last 5 in the desktop side panel |

On screens 1200px wide and up the layout is: navigation, phone frame, and a right-hand "At a glance" panel (recent readings table, export shortcuts, recent activity). Below 1200px the panel is hidden and makes no requests.

## Account and privacy (Sprint 6)

| Method | Route | What |
|---|---|---|
| GET | /api/v1/account/export | downloads everything we hold about you as one JSON file (never the password hash) |
| POST | /api/v1/account/password | `{currentPassword, newPassword}`. Logs out every other device, keeps this one |
| POST | /api/v1/account/delete | `{password, confirm: "DELETE"}`. Permanently erases the account and all its data |

Details worth knowing:
- Deleting removes the profile, readings (and their edit history), contacts, alerts, reports **and the activity log**. Nothing is kept.
- A wrong password returns **403**, not 401, because the app treats 401 as "your session ended" and would log you out.
- Wrong-password attempts on these two routes are limited to 8 per 15 minutes, so a stolen session cannot be used to guess the password.
- "Log out other devices" works by putting a short fingerprint of the password hash inside the login cookie. Cookies issued before this feature existed have no fingerprint and simply expire within 7 days.
- Demo accounts have no password: they cannot change one, and can delete themselves by typing DELETE.
- `POST` is used for deletion because some proxies drop request bodies on `DELETE`.

Add to the QA checklist:
- [ ] Reports screen > Account and privacy > Download my data saves a `.json` file with your readings and contacts in it
- [ ] Change password: a wrong current password shows an error and you stay logged in; a correct one works, and a second browser that was logged in is logged out
- [ ] Delete my account: wrong password is refused; typing `delete` in lowercase is refused; the correct password and `DELETE` returns you to the login page with a confirmation, and logging in again fails

## PDF, reminders, install and 112 (Sprint 7)

| Method | Route | What |
|---|---|---|
| GET | /api/v1/reports/:id/pdf?tz=Africa/Lagos | a saved report as a PDF file. `tz` makes the times match the viewer's clock; an unknown zone falls back to UTC |

- **PDF** is built on the server with `pdf-lib` (pure JavaScript, no browser or system tools needed, so it works on free hosting). It mirrors the on-screen report: patient details, readings summary, flagged readings (header repeats across pages), automatic notes, patient notes, disclaimer, and "Page x of y" on every page. The file name comes from the stored dates, never from user text.
- **PDF limitation:** the built-in PDF fonts only cover Western European letters. Accents they cannot draw are dropped ("ọ" prints as "o") and anything else (emoji, other scripts) prints as "?". Printing the report from the browser keeps every character. Embedding a Unicode font would fix it fully.
- **Reminder banner** on Home: appears only if you already have readings and none were logged today (by your own clock). "Not today" hides it until tomorrow, remembered per account in this browser.
- **Install on your phone:** `manifest.json`, icons in `client/assets/`, and a tiny `sw.js`. The service worker deliberately caches nothing, because this is health data and a cached copy could show stale or someone else's readings. Chrome and Android offer an Install button (Reports > Install on your phone); on iPhone use Safari's Share > Add to Home Screen.
- **112 button** on the SOS screen is a plain `tel:` link. 112 is the emergency number in Nigeria and across Europe. It is fixed for now; making it editable per user would need a database change.

Add to the QA checklist:
- [ ] Open a saved report, tap **Download PDF**: the file opens, shows your details, and has no missing pages
- [ ] Put a name with accents (Adébáyọ̀) in your profile, make a report, download the PDF: the name appears without crashing
- [ ] Log in on a day you have not taken a reading: the reminder shows; **Not today** hides it and it stays hidden after a refresh
- [ ] SOS screen: **Call emergency services (112)** opens your phone's dialler with 112
- [ ] On a phone: Add to Home Screen, open it from the icon, and it opens without the browser bar

## Deploying for free (Render web service + Neon database)

Cost: $0. Render hosts the app and Neon hosts the database. Render's own free database is deleted after 30 days, so we do not use it.

1. **Database.** Create a free project at neon.tech. Copy the connection string (it looks like `postgresql://user:pass@host/dbname?sslmode=require`).
2. **Code.** Push the repo to GitHub.
3. **App.** On Render: **New > Blueprint**, pick the repo. When asked for `DATABASE_URL`, paste the Neon string. `JWT_SECRET` is generated for you.
4. The build runs `node scripts/use-postgres.js` (switches Prisma from SQLite to PostgreSQL at build time) and `prisma db push` (creates the tables). Local development stays on SQLite.
5. Open the service URL. Real users can now sign up, and **Try the demo** works too. **Do not run `npm run db:seed` in production**: it creates accounts with published passwords, and the script refuses to run when `NODE_ENV=production`.

**Free-tier behaviour to expect:** the app goes to sleep after about 15 minutes without visitors, and the first visit afterwards takes roughly 30 to 60 seconds to wake. Open the site a minute before any demo or presentation. Free-tier terms change, so confirm them on each provider's pricing page.

Railway or any other Node host also works: root directory `server`, build command `npm install && node scripts/use-postgres.js && npx prisma generate && npx prisma db push --skip-generate`, start command `npm start`, and set `NODE_ENV=production`, `JWT_SECRET` (32+ random characters) and `DATABASE_URL`.

**Trade-off to know about:** production uses `prisma db push`, not versioned migrations, because the SQLite migration SQL is not valid on Postgres. That is fine for a capstone. For a real product, generate Postgres migrations once (`prisma migrate dev` against a Postgres database), commit them, and switch the build to `prisma migrate deploy`.

Production refuses to start if `JWT_SECRET` is shorter than 32 characters or is a known placeholder. Cookies are `Secure` when `NODE_ENV=production`, which needs HTTPS (Render provides it).

## Security review (Sprint 5)

| Area | State |
|---|---|
| SQL injection | Prisma only, no string-built SQL anywhere |
| XSS | Client builds the DOM with `textContent`; no `innerHTML` with user data. Helmet CSP restricts scripts to this origin and jsDelivr |
| Passwords | bcrypt (cost 10), 8 to 72 characters, constant-time-ish login so unknown emails are not revealed by response time |
| Sessions | JWT in an httpOnly, SameSite=Lax cookie, `Secure` in production, 7-day expiry, user re-checked in the database on every request |
| CSRF | SameSite=Lax plus a server check that any `Origin` header on a write request matches our own host |
| Rate limits | Login: 10 failed attempts per 15 min. Register/demo: 30 per 15 min. SOS and reports: own limits. Whole API: 1000 per 15 min |
| Data exposure | Every query is scoped to `req.user.id`; other users' ids return 404. API responses are `Cache-Control: no-store` |
| CSV export | Cells starting with `=`, `+`, `-`, `@` are prefixed so spreadsheets do not run them as formulas |
| Input limits | Request bodies capped at 100 kB (413 JSON error beyond that), all bodies validated with zod |
| Secrets | `.env` is git-ignored, `.env.example` is committed, weak secrets rejected in production |
| Seed script | Refuses to run in production |

**Known gaps, on purpose:** no email verification or password reset (you chose this in the spec); no account deletion screen; the CDN scripts (Bootstrap, Chart.js) are loaded without Subresource Integrity hashes. To add them, copy each file's SRI hash from the jsDelivr page into an `integrity` attribute, or download the files into `client/vendor/` and serve them yourself.

## Accessibility (Sprint 5)

- Skip link, one `main` landmark, labelled navigation, and focus moves to the content after every screen change (with a spoken "Reports screen" style announcement).
- Colour contrast checked against WCAG AA (4.5:1) in light and dark themes. The first pass found failures in status badges, muted text, the hero gradient and the SOS button, all fixed.
- Reduced motion: the pulse waveform is drawn still, chart animation is off, skeleton shimmer and transitions are disabled.
- SOS: usable by keyboard (hold Enter or Space), the countdown dialog traps focus, Escape cancels, and a spoken warning is given at 5 seconds.
- Charts have a text summary in their label; tables use proper headers and a caption.
- Loading skeletons, friendly empty states, plain-language errors (including "cannot reach the server" when offline), and a clear message when the session expires.

Not done: a full screen-reader pass with real assistive technology. Do one before calling this production-ready.

## Manual QA checklist

Run this on a phone-width window and on a 1400px-wide window, in light and dark.

**Accounts**
- [ ] Sign up logs you in straight away (no verification step)
- [ ] Wrong password shows an error, and the 11th failed attempt in 15 minutes is blocked
- [ ] "Try the demo" opens with 30 days of data; log out and back in works
- [ ] Deleting the login cookie in dev tools and clicking a tab shows "Your session expired"

**Measure**
- [ ] Each metric: Start measuring runs about 12 seconds, saves a reading, shows the badge
- [ ] Manual entry rejects impossible values (HR 500, diastolic higher than systolic) with a clear message
- [ ] A critical reading shows the "Open emergency alerts" prompt

**History**
- [ ] Day / Week / Month and (desktop) custom range all redraw the chart and KPIs
- [ ] Log: filter by metric, status and dates; Load more; edit; delete then Undo; Recently deleted then Restore
- [ ] CSV and JSON export match the filters; open the CSV in a spreadsheet

**Reports**
- [ ] Build a report with a date range and a metric subset; print preview looks clean on one or two pages and shows the disclaimer
- [ ] Saved reports reopen later with the same numbers
- [ ] Account activity lists your login, export and report events

**Emergency**
- [ ] SOS with no contacts explains what to do
- [ ] Releasing the button early cancels the hold
- [ ] Full hold starts the 10 second countdown; Cancel sends nothing
- [ ] Letting it finish puts a message in the outbox; a second try inside 5 minutes is refused

**Desktop panel (1200px and up)**
- [ ] Recent readings, export links and activity appear beside the phone and refresh after you save a reading
- [ ] Shrinking the window below 1200px hides the panel

**Accessibility**
- [ ] Tab from the top: skip link first, then everything in a sensible order with a visible focus ring
- [ ] Complete the SOS flow using only the keyboard
- [ ] With "reduce motion" on in your OS, the waveform is still and nothing shimmers
- [ ] Zoom to 200%: no text is cut off or overlapping
