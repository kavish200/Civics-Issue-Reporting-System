# Civics Issue Reporting System

A civic issue reporting platform with a citizen/officer mobile app, mobile API, and browser-based administration panel.

## Project layout

- `mobile/` - Expo React Native app for citizens and officers.
- `MobileBackend/` - Express API for the mobile app (default port `5001`).
- `Backend/` - Express admin API (default port `5000`) and seed script.
- `Backend/admin-panel/` - Vite administration UI.
- `shared/` - Shared MongoDB models and domain services.

## Prerequisites

- Node.js 20.19 or newer and npm (required by the Vite 8 admin panel).
- MongoDB running locally or a MongoDB Atlas connection string.
- Expo Go or an Android/iOS emulator to run the mobile app.

Install workspace dependencies from the repository root:

```sh
npm install
```

## Environment variables

Create separate `.env` files in `Backend/`, `MobileBackend/`, and `mobile/` as applicable. Never commit real credentials.

### Admin API and seeding (`Backend/.env`)

| Variable | Required | Default / purpose |
|---|---|---|
| `MONGO_URI` | Yes | MongoDB connection string. |
| `JWT_SECRET` | Yes | Secret used to sign and verify API tokens. |
| `PORT` | No | Admin API port; defaults to `5000`. |
| `JWT_EXPIRES_IN` | No | Token lifetime; defaults to `7d`. |
| `NODE_ENV` | No | Set to `development` to include detailed API errors. |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | No | Seeded admin identity; defaults are defined in `Backend/scripts/seed.js`. |
| `OFFICER1_NAME`, `OFFICER1_EMAIL`, `OFFICER1_PASSWORD` | No | First seeded officer identity. |
| `OFFICER2_NAME`, `OFFICER2_EMAIL`, `OFFICER2_PASSWORD` | No | Second seeded officer identity. |

### Mobile API (`MobileBackend/.env`)

| Variable | Required | Default / purpose |
|---|---|---|
| `MONGO_URI` | Yes | MongoDB connection string. |
| `JWT_SECRET` | Yes | Must match the secret used by the API that issues the user's token. |
| `PORT` | No | Mobile API port; defaults to `5001`. |
| `HOST` | No | Bind address; defaults to `0.0.0.0`. |
| `JWT_EXPIRES_IN` | No | Token lifetime; defaults to `7d`. |
| `NODE_ENV` | No | Set to `development` to include detailed API errors; tests set `test`. |
| `AUTO_DISPATCH` | No | Automatically assigns new reports unless set to `false`. |
| `GEMINI_API_KEY` | No | Enables Gemini-assisted report/photo validation. |
| `GEMINI_MODEL` | No | Gemini model; defaults to `gemini-3.5-flash-lite`. |
| `GEMINI_TIMEOUT_MS` | No | Timeout for Gemini validation requests. |
| `CLOUDINARY_CLOUD_NAME` | No | Optional Cloudinary upload target. `CLOUDINARY_NAME` is also accepted by the upload helper. |
| `CLOUDINARY_API_KEY` | No | Optional Cloudinary API key. |
| `CLOUDINARY_API_SECRET` | No | Optional Cloudinary API secret. |

If Cloudinary is not configured or an upload fails, images are saved under `MobileBackend/uploads/`.
Use the same `MONGO_URI` and `JWT_SECRET` in both backends when they are serving the same users and data.

### Mobile app (`mobile/.env`)

| Variable | Required | Purpose |
|---|---|---|
| `EXPO_PUBLIC_API_URL` | Yes | Mobile API base URL, including `/api`. Use `http://10.0.2.2:5001/api` for the Android emulator, `http://localhost:5001/api` for the web/local environment, or your computer's LAN IP for a physical device. |

### Admin panel (`Backend/admin-panel/.env`)

| Variable | Required | Default / purpose |
|---|---|---|
| `VITE_API_URL` | No | Admin API base URL; defaults to `http://localhost:5000/api`. |

## Run locally

Start MongoDB first. In separate terminals, start both APIs:

```sh
npm run dev -w Backend
npm run dev -w MobileBackend
```

Seed the admin and officer accounts (the script reads `Backend/.env`):

```sh
npm run seed -w Backend
```

Start the Vite admin panel:

```sh
cd Backend/admin-panel
npm install
npm run dev
```

Start the Expo app:

```sh
cd mobile
npm install
npx expo start --clear
```

Choose the `EXPO_PUBLIC_API_URL` host based on where the app runs; `localhost` on a physical phone refers to the phone, not your development computer.

## Features

- Citizen issue reporting with image and location capture, plus offline drafts and sync.
- AI-assisted legitimacy/photo validation when Gemini is configured.
- Nearby duplicate detection using report location, category, and configured matching rules.
- Priority scoring based on category severity, duplicate report count, and issue age.
- Automatic officer dispatch with active-workload balancing.
- In-app and push-token notifications for assignments and issue status updates.
- Officer progress updates with remarks and separate resolution proof images.
- Citizen issue tracking, resolution confirmation, ratings, and feedback.
- Admin API and dashboard for managing users and issues.

## Tests and checks

Run the repository Jest suites (including shared and backend tests):

```sh
npm test -- --runInBand
```

Run only the MobileBackend tests:

```sh
npm test -w MobileBackend -- --runInBand
```

Type-check the mobile app:

```sh
cd mobile
npx tsc --noEmit
```

Build the admin panel:

```sh
cd Backend/admin-panel
npm run build
```
