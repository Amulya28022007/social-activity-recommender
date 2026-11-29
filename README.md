# social-activity-recommender
A location-based social activity recommendation system that suggests nearby activities based on user interests, availability, distance and past interactions.

## Run locally

The project has a Vite frontend and a Node API. Start both in separate terminals:

```sh
cd backend
npm install
npm run dev
```

```sh
cd frontend
npm install
npm run dev
```

Vite forwards `/api` requests to `http://localhost:3001`. The API stores user profiles and search history in `backend/data/db.json` (created on first write). The supplied activities are sample events in Bengaluru; update `activities` in `backend/src/server.js` to add or change events.

## Email notifications

Copy `backend/.env.example` to `backend/.env` and set valid SMTP credentials and a sender address. The server checks every `NOTIFICATION_CHECK_MINUTES` for matching events starting in the next seven days, sends each user one email per matching event, and records sent notifications to avoid duplicates. Without SMTP settings, registration and recommendations still work and the API reports email as unconfigured.

This starter uses a local JSON data file. For a deployed multi-instance service, replace it with a shared database and run notification scheduling as a single worker.

## Email and registration APIs

The server reads the existing SMTP settings from `backend/.env` and uses Gmail SMTP when configured. Keep that file private; the server never returns or logs SMTP credentials or OTP values. Existing environment values are left untouched.

- `POST /api/register` saves or updates a profile and sends one welcome email for a newly created profile. Email failure does not undo registration.
- `POST /api/verification/send-otp` with `{ "email": "..." }` sends a six-digit code. Codes expire after 10 minutes, are stored as salted scrypt hashes, and are limited to one request per minute and five per hour.
- `POST /api/verification/verify-otp` with `{ "email": "...", "otp": "123456" }` verifies the address. Codes allow five attempts and cannot be reused.
- `POST /api/activities/:activityId/register` with `{ "userId": "..." }` persists an activity registration before sending its confirmation. Duplicate registrations do not send duplicate confirmations.

The scheduler checks every `NOTIFICATION_CHECK_MINUTES` and sends one reminder 24 hours before a registered activity starts. Activity timestamps include their UTC offset, and email dates use the event's `timeZone` when present (otherwise Asia/Kolkata). Sent reminder claims are saved in the JSON database so a server restart does not repeat them. The existing preference-based upcoming activity emails remain enabled.

Run the mock-transport backend tests with `cd backend && npm test`. These cover email content, OTP expiry and limits, duplicate protection, persistence-before-send behavior, and restart-safe reminders. They do not send real email; verify Gmail delivery separately using credentials configured locally.

## Authentication API

Set a private `JWT_SECRET` of at least 32 bytes in `backend/.env` before using authentication. Passwords are hashed with bcrypt. Access tokens expire after 15 minutes; logout revokes the token in the local JSON store, and a password reset invalidates all earlier tokens for that account.

- `POST /api/auth/register` with `{ "name", "email", "password", "ageGroup?", "availability?", "interests?" }` creates an account, sends the existing email verification OTP, and sends the welcome email. The response never includes the password hash or OTP.
- `POST /api/auth/login` with `{ "email", "password" }` returns a bearer token only after email verification.
- `POST /api/auth/logout` requires `Authorization: Bearer <token>` and revokes that token.
- `POST /api/auth/forgot-password` with `{ "email" }` sends a reset OTP. `POST /api/auth/reset-password` with `{ "email", "otp", "newPassword" }` verifies it and sets the new password.
- `GET /api/profile` and `PATCH /api/profile` require a bearer token. Profile updates accept only `name`, `ageGroup`, `availability`, and `interests`; account IDs, email, role, and credentials cannot be changed there.

The current project has no MongoDB setup, so these routes use the existing local JSON store. The existing React pages are unchanged; the authentication endpoints are ready for a later frontend integration.

## Development-only SMTP test

The backend registers `GET /api/email-test` only when `NODE_ENV=development` (or when started with the `npm run dev` watch script and no explicit `NODE_ENV`). It only accepts loopback requests, verifies SMTP, then sends a test message to `SMTP_USER`; it is not registered in production.

To test it, make sure `backend/.env` contains valid SMTP values, stop any backend already using port 3001, then run:

```sh
cd backend
NODE_ENV=development npm start
```

In a second terminal, call:

```sh
curl -i http://localhost:3001/api/email-test
```

A successful response means the SMTP handshake/authentication succeeded and Nodemailer accepted the test message. Check the configured Gmail inbox (and spam folder). A `503` means SMTP is not configured; a `502` means the SMTP connection or send failed; a `429` means wait one minute before retrying. The response never includes SMTP credentials or the SMTP username.
