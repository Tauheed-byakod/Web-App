# CivicGaps

**Report it. Track it. Make them fix it.**

CivicGaps is an AI-powered municipal issue reporting and public accountability platform for Metro City. Residents can place issues on a live map, get structured AI triage and semantic duplicate checks, converse with a grounded Civic AI Assistant, follow verified public timelines, and hold municipal departments accountable on a live scorecard.

## AI Intelligence Architecture

```text
┌──────────────────────────────────────────────────────────┐
│ React 18 + Vite                                          │
│ Report Triage · Semantic Duplicates · Civic AI Assistant │
│ Official AI Operational Insights · Maps · Recharts       │
└────────────────────────────┬─────────────────────────────┘
                             │ REST / Socket.IO
┌────────────────────────────▼─────────────────────────────┐
│ Express API + Provider-Independent AI Service Layer      │
│  ├─ ai/providers/ (Gemini · OpenAI GPT · Anthropic)      │
│  ├─ ai/prompts.js (versioned grounded prompts)           │
│  ├─ ai/schemas.js (Zod output validation & PII redaction)│
│  ├─ ai/embeddings.js (vector cosine duplicate detection) │
│  ├─ ai/chatService.js (RAG grounded civic assistant)     │
│  └─ ai/insightsService.js (cached operational insights)  │
└────────────────────────────┬─────────────────────────────┘
                             │
┌────────────────────────────▼─────────────────────────────┐
│ SQLite (better-sqlite3, WAL mode)                        │
│ issues + AI triage columns · issue_embeddings · cache    │
└──────────────────────────────────────────────────────────┘
```

### AI Capabilities

1. **Multi-Provider LLM Abstraction (`AI_PROVIDER=gemini|openai|anthropic`)**:
   - Uses official SDKs (`@google/genai`, `openai`, `@anthropic-ai/sdk`) with Google Gemini as the default provider.
   - Configurable model selection, request timeouts (`AI_TIMEOUT_MS`), exponential-backoff retries (`AI_MAX_RETRIES`), PII redaction before outbound calls, and zero client-side key exposure.
2. **Structured Issue Triage & Enrichment (`POST /api/issues/analyze`, `POST /api/issues/:id/enrich`, async background enrichment)**:
   - Returns Zod-validated JSON: `category`, official `department`, `severity`, `priority` (`P1-Urgent`..`P4-Low`), `summary`, `description`, `extractedLocation`, `recommendedAction`, `reasoning`, `confidence`, and verified `similarIssues`.
   - When an AI provider is unconfigured or unavailable, the UI explicitly indicates `AI Unavailable · Fallback` and never presents rule-based fallback values as AI-generated.
3. **Semantic Duplicate Detection (`POST /api/issues/similar`)**:
   - Uses vector embeddings (`gemini-embedding-001` or `text-embedding-3-small`) stored in `issue_embeddings` and cosine similarity to catch duplicate complaints even with different wording.
   - Transparently falls back to geographic proximity only when no embedding key is configured.
4. **Grounded RAG Civic Assistant (`POST /api/ai/chat`)**:
   - Multi-turn conversational assistant grounded in live SQLite issue records, `#ID` status lookups, SLA rules, departments, and wards. Cited `#ID`s are verified against retrieved database records to prevent hallucinated updates.
5. **Official & Admin Operational Insights (`GET /api/official/insights`)**:
   - Summarizes recurring civic patterns, affected wards, SLA risks, and department recommendations with persistent SQLite caching (15-minute TTL).

## Local Setup

Requirements: **Node.js 20 LTS** or newer and **npm**.

From the repository root:

```powershell
npm run install:all
Copy-Item .env.example server\.env
npm run seed
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The API health check is at [http://localhost:4000/api/health](http://localhost:4000/api/health).

### AI Provider Configuration (`server/.env`)

- **Google Gemini (Default):** Set `AI_PROVIDER=gemini` and `GEMINI_API_KEY=...` (default model `gemini-3.5-flash-lite`, embedding `gemini-embedding-001`).
- **OpenAI GPT:** Set `AI_PROVIDER=openai` and `OPENAI_API_KEY=...` (default model `gpt-4o-mini`, embedding `text-embedding-3-small`).
- **Anthropic Claude:** Set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY=...` (default model `claude-3-5-haiku-latest`; optionally pair with `GEMINI_API_KEY` or `OPENAI_API_KEY` for vector embeddings).

### Scripts

- `npm run install:all`: Install root, server, and client dependencies.
- `npm run seed`: Reset and seed the demo SQLite database (100 issues, 8 wards, 5 departments, 30 citizens, 5 officials, 1 admin).
- `npm run dev`: Run both the Express API (`--watch`) and Vite frontend concurrently.
- `npm test`: Run backend unit and integration tests (`node --test`).
- `npm run build`: Build the production frontend bundle in `client/dist/`.
- `npm start`: Start the Express API server (serves `client/dist/` in production).

## Demo Logins (Development Seed)

All seeded demo accounts use password **`demo123`**:

| Role | Email | Demo scope |
|---|---|---|
| Citizen | `citizen@demo.com` | Report, AI triage, Civic Assistant, vote, notifications |
| Official | `official@demo.com` | Roads queue, AI insights, status updates |
| Admin | `admin@demo.com` | Citywide queue, AI insights, reassignment, catalog |

## Testing

```powershell
npm test
npm run build
```

## Production Deployment

1. Set environment variables on your host (do not commit `server/.env`):
   - `NODE_ENV=production`
   - `PORT=4000`
   - `JWT_SECRET`: cryptographically random secret (16+ characters; startup fails fast in production if missing or placeholder).
   - `CLIENT_ORIGIN`: comma-separated allowed origin(s).
   - `AI_PROVIDER` and corresponding API key (`GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`).
   - `DATABASE_PATH` and `UPLOAD_DIR`: point both to a **persistent disk/volume**.
2. Build and start:
   ```bash
   npm run install:all
   npm run build
   npm start
   ```

## Accountability Score Formula

For each department or ward, each component is clamped to 0–100:

```text
25% × response speed   (100 − average response hours / 2)
25% × resolution speed (100 − average resolution hours / 12)
40% × resolution rate  (resolved reports / all reports × 100)
10% × SLA compliance   (1 − overdue open reports / all reports) × 100
```

SLA targets are 72 hours for potholes, 24 for water leaks, 48 for garbage and drainage, and 120 for streetlights and other issues.
