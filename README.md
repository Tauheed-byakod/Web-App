# CivicGaps

**Report it. Track it. Make them fix it.**

CivicGaps is a municipal issue reporting and public accountability web application for Metro City. Residents can place issues on a live map, follow a public response timeline, support community priorities and receive real-time status updates. Department and ward performance is visible on a public scorecard.

## Features

- Photo-supported issue reporting (JPEG, PNG, WebP up to 5 MB with server-side signature validation), map pinning, geolocation and nearest-ward assignment.
- Gemini-powered civic issue analysis for category, severity and complaint drafting; deterministic text-based rule suggestions are shown when Gemini is not configured or unavailable.
- OpenStreetMap exploration map with clustered, status-colored markers, search, sorting, filters (category, status, department, ward, overdue SLA) and list view.
- Nearby duplicate hints within 100 metres for the same category.
- Public issue timelines, category-specific SLA badges, response/resolution metrics, before/after resolution photos and public comments.
- Department and ward leaderboards with a documented Accountability Score, service-time charts and overdue backlog.
- Five monthly priority votes per citizen, enforced on the server, plus an official priority queue.
- Persistent notifications delivered in real time via Socket.IO to reporters and issue supporters.
- Citizen points, badges and a contributor leaderboard.
- Citizen, department official and administrator dashboards, plus an optional development Demo Mode panel.
- Responsive interface with light/dark mode. Gemini analysis is optional; the core application does not require an API key.

## Architecture

```text
┌─────────────────────────────────────┐
│ React 18 + Vite                     │
│ Router · Tailwind · Recharts        │
│ React-Leaflet · Socket.IO client    │
└─────────────────┬───────────────────┘
                  │ REST / Socket.IO
┌─────────────────▼───────────────────┐
│ Express API + JWT role middleware   │──── Optional Gemini API
│ Helmet · Rate Limit · Zod · Multer  │     (server-side analysis)
└───────────────┬─────────────────────┘
                │
┌───────────────▼─────────────────────┐
│ SQLite (better-sqlite3, WAL mode)   │
│ auto-schema · UTC timestamps        │
└─────────────────────────────────────┘
```

The database and uploaded image files live under `server/data/` and `server/uploads/` (configurable via `DATABASE_PATH` and `UPLOAD_DIR`). The schema and baseline wards/departments are initialized automatically whenever the server starts.

## Local Setup

Requirements: **Node.js 20 LTS** or newer and **npm**.

From the repository root:

```powershell
npm run install:all
Copy-Item .env.example server\.env
npm run seed
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) (or [http://localhost:5173](http://localhost:5173)). The API health check is at [http://localhost:4000/api/health](http://localhost:4000/api/health).

### Scripts

- `npm run install:all`: Install root, server, and client dependencies.
- `npm run seed`: Reset and seed the demo SQLite database (100 issues, 8 wards, 5 departments, 30 citizens, 5 officials, 1 admin).
- `npm run dev`: Run both the Express API (`--watch`) and Vite frontend concurrently.
- `npm test`: Run backend unit and integration tests (`node --test`).
- `npm run build`: Build the production frontend bundle in `client/dist/`.
- `npm start`: Start the Express API server (serves `client/dist/` automatically when `NODE_ENV=production` or `SERVE_CLIENT=true`).

### Gemini AI Analysis (Optional)

To enable real Gemini analysis, add your Google Gemini API key to `GEMINI_API_KEY` in `server/.env`, then restart the API. The key is read only by the backend and must never be added to client-side Vite variables. If `GEMINI_API_KEY` is unset or Gemini returns an error/rate limit, the report form clearly labels text-based rule suggestions instead.

## Demo Logins (Development Seed)

All seeded demo accounts use password **`demo123`**:

| Role | Email | Demo scope |
|---|---|---|
| Citizen | `citizen@demo.com` | Report, support, vote, profile and notifications |
| Official | `official@demo.com` | Roads department priority queue and status updates |
| Admin | `admin@demo.com` | Citywide queue, reassignment, department & ward catalog |

In development builds (`npm run dev`), the floating **Demo Mode** panel is enabled for quick role switching. In production builds (`npm run build`), Demo Mode is hidden unless `VITE_DEMO_MODE=true` is explicitly set at build time.

## Testing

```powershell
npm test
npm run build
```

The test suite covers health/meta initialization, registration/login/JWT validation, role authorization, upload magic-byte validation, nearby duplicate detection, upvote and monthly 5-vote limits, status workflow transitions, notifications, leaderboard scoring, and Gemini fallback rules.

## Production Deployment

1. Set environment variables on your host (do not commit `server/.env`):
   - `NODE_ENV=production`
   - `PORT=4000` (or platform-assigned port)
   - `JWT_SECRET`: a cryptographically random secret of at least 16 characters (startup fails fast in production if missing or left at a placeholder value).
   - `CLIENT_ORIGIN`: comma-separated production origin(s) for CORS and Socket.IO.
   - `DATABASE_PATH` and `UPLOAD_DIR`: point both to a **persistent disk/volume** so SQLite data and uploaded photos survive redeploys/restarts.
   - `GEMINI_API_KEY` (optional): server-side Gemini API key.
2. Build and start:
   ```bash
   npm run install:all
   npm run build
   npm start
   ```
   Express serves the built SPA from `client/dist/` alongside `/api` and `/uploads`.
   - Note: Serverless platforms with ephemeral filesystems (e.g., standard Vercel functions) are not suitable for local SQLite + local disk uploads without external persistent storage; deploy on a Node host with persistent volume support (e.g., Render, Railway, Fly.io, or a VPS).

## Accountability Score Formula

For each department or ward, each component is clamped to 0–100:

```text
25% × response speed   (100 − average response hours / 2)
25% × resolution speed (100 − average resolution hours / 12)
40% × resolution rate  (resolved reports / all reports × 100)
10% × SLA compliance   (1 − overdue open reports / all reports) × 100
```

If there is no response or resolution history yet, that speed component is neutral (50). SLA targets are 72 hours for potholes, 24 for water leaks, 48 for garbage and drainage, and 120 for streetlights and other issues.
