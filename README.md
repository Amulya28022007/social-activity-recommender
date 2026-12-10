# Nearby – Social Activity Recommender

Nearby is a React/Vite application backed by Express. It supports email-verified accounts, activity discovery and management, browser location, interaction history, distance-aware recommendations, and optional email notifications.

## Start locally

Use two terminal windows.

Terminal 1, backend:

```sh
cd backend
npm install
npm run dev
```

Terminal 2, frontend:

```sh
cd frontend
npm install
npm run dev
```

Open the URL printed by Vite, normally `http://localhost:5173`. Vite proxies `/api` requests to the backend on port `3001`.

The backend reads `backend/.env` without replacing it. If you are setting up a new checkout, copy `backend/.env.example` to `backend/.env` and fill in your own values. Set a private `JWT_SECRET` of at least 32 bytes. Email settings are optional for local use. Without SMTP, new accounts are marked verified so the rest of the local app remains usable; with SMTP configured, account email verification is required. The actual `.env` file is ignored by Git.

### Google Maps setup

The embedded Explore map uses the Google Maps JavaScript API and needs a browser API key. From the repository root:

```sh
cp frontend/.env.example frontend/.env
```

Replace `VITE_GOOGLE_MAPS_API_KEY` with a key from a Google Cloud project. Enable **Maps JavaScript API** and billing for that project. In Google Cloud Console, restrict the key to **Websites (HTTP referrers)** and allow `http://localhost:5173/*`, `http://127.0.0.1:5173/*`, plus your deployed site origin. Under API restrictions, allow **Maps JavaScript API** only. The key is necessarily sent to browsers, so restrict it by both referrer and API. Restart Vite after changing the file. External Google Maps directions work without this API key. The map uses only the Maps JavaScript API; it does not request geocoding, routing, Places, or traffic services.

Google Maps setup links: [create and restrict a Maps API key](https://developers.google.com/maps/documentation/javascript/get-api-key), [load the Maps JavaScript API](https://developers.google.com/maps/documentation/javascript/load-maps-js-api), and [Google Maps directions URLs](https://developers.google.com/maps/documentation/urls/get-started).

## Database

Mongoose models are provided for users, activities, activity registrations, interactions, search history, email events, sent notifications, and revoked tokens. Add a private `MONGODB_URI` in `backend/.env` to use MongoDB Atlas. Set `MONGODB_REQUIRED=true` if startup should fail instead of falling back when Atlas is unavailable.

No Atlas URI was present when this implementation was completed, so the app defaults to `backend/data/db.json`. This local store is useful for a single-process college demo; use MongoDB for shared or deployed data. The initial sample activities are clearly marked as sample listings and have no coordinates, because their exact venues were not verified. They can be explored, but are not presented as geo-ranked recommendations.

## Main features

- Register with name, email, password, age group, interests, availability, a preferred 2/5/10/15/25/50 km radius, and participant/organiser account type.
- Verify email with a short-lived, hashed OTP when SMTP is configured. Login issues a short-lived JWT; logout revokes the current token. Password reset uses a separate expiring OTP.
- Use the profile editor to update preferences. Protected fields such as role and account ID cannot be edited there.
- Grant browser location permission to update coordinates while the page is open. The page watches position changes, refreshes about every five minutes, recalculates activity distances and recommendations from the latest GPS point, and stops the watcher on logout or when location is disabled. It does not track users after the browser closes.
- Explore can show the current GPS position, its accuracy circle, a selectable 5/10/25/50 km radius and category-coloured activity markers in Google Maps. Activities without coordinates appear separately and are never assigned a guessed marker; neighbourhood-level coordinates are labelled approximate. Map cards and markers stay in sync, and directions support driving, walking and cycling.
- Browse activities, search, filter by category, like, skip, register, cancel, mark attendance, and submit feedback.
- Organisers can create, edit, and delete their activities and see registrations for activities they own. They must provide verified coordinates and a valid event timezone.
- Recommendations use the configured weights: interest 35%, distance 25%, availability 20%, interaction history 10%, and search/relevance 10%. Haversine distance and the user's maximum distance are applied. Past, full, skipped, already joined, and out-of-range activities are excluded.
- Email notifications include welcome, email verification, activity registration confirmation, upcoming-interest notifications, and one reminder within 24 hours of an activity. Delivery errors do not undo account or activity registration. `NOTIFICATION_CHECK_MINUTES` controls scheduler checks.

## API groups

All routes are under `/api`.

- Auth: `POST /auth/register`, `/auth/login`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`.
- Email verification: `POST /verification/send-otp`, `/verification/verify-otp`.
- Profile: `GET /profile`, `PATCH /profile`, `PATCH /profile/location`, and `GET /me/activity-state`.
- Activities: `GET /activities`, `GET /activities/:id`, `POST /activities`, `PATCH /activities/:id`, `DELETE /activities/:id`.
- Activity actions: `POST` and `DELETE /activities/:id/register`; `POST /activities/:id/interactions`, `/attendance`, and `/feedback`.
- Recommendations/search: `GET /recommendations`, `POST /searches`.
- Organiser: `GET /organizer/activities`, `GET /activities/:id/participants`.
- Health: `GET /health`.

The SMTP test route `GET /api/email-test` is available only in development mode and only from loopback.

## Checks

```sh
cd backend && npm test
cd ../frontend && npm run lint && npm run build
```

The automated backend tests cover authentication, OTPs, email failure behavior, activity registration and capacity, recommendation scoring and distance, preferred radius validation, and reminder deduplication.
