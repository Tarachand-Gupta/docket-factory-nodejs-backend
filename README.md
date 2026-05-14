# DocketAI — Node.js Backend

Express + Prisma business API for the DocketAI platform. Handles auth, workspaces, projects, file uploads (Cloudinary), credits/payments (Razorpay), and orchestrates the Python AI backend for transcription, PDF extraction, and (future) question generation.

For API contracts, see [`API.md`](./API.md).

---

## Stack

| Layer | Tech |
|---|---|
| Runtime | Node.js 18+ |
| Framework | Express 4 |
| Database | PostgreSQL (shared with Python; this service owns the `node` schema) |
| ORM | Prisma 6 |
| Auth | JWT (access + refresh) + email OTP via Nodemailer |
| File storage | Cloudinary (Multer for upload) |
| Payments | Razorpay |
| Misc | Helmet, CORS, express-rate-limit |

---

## Prerequisites

- **Node.js ≥ 18** — `node --version`
- **PostgreSQL ≥ 14** running locally or remotely
- **Cloudinary** free account (for PDF / audio storage)
- **Gmail SMTP** app password (for OTP emails) — optional in dev
- **Razorpay** sandbox keys — optional unless testing payments
- **Python backend running** on `localhost:8000` for transcription / PDF extraction

---

## Setup

### 1. Install dependencies

```bash
cd docket-ai-backend-main
npm install
```

### 2. Create the database

The Node and Python backends share one PostgreSQL instance using separate schemas. Create the DB (skip if it already exists):

```bash
createdb docket_factory
```

Both backends will create their own schemas (`node` and `public`) inside this database on first migration.

### 3. Configure environment variables

Copy the example and fill it in:

```bash
cp .env.example .env
```

Required values:

| Variable | Purpose | Example |
|---|---|---|
| `PORT` | HTTP port | `5001` |
| `NODE_ENV` | Environment | `development` |
| `DATABASE_URL` | Postgres URL — **must include `?schema=node`** | `postgresql://docket:docket_pass@localhost:5432/docket_factory?schema=node` |
| `JWT_SECRET` | Signing secret for access tokens | any long random string |
| `JWT_REFRESH_SECRET` | Signing secret for refresh tokens | any long random string |
| `JWT_EXPIRES_IN` | Access-token TTL | `7d` |
| `CLIENT_URL` | Allowed CORS origin (frontend) | `http://localhost:5173` |
| `PYTHON_API_URL` | Python backend base URL | `http://localhost:8000/api/v1` |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud | — |
| `CLOUDINARY_API_KEY` | Cloudinary key | — |
| `CLOUDINARY_API_SECRET` | Cloudinary secret | — |
| `EMAIL_HOST` | SMTP host | `smtp.gmail.com` |
| `EMAIL_PORT` | SMTP port | `587` |
| `EMAIL_USER` | SMTP user | `you@gmail.com` |
| `EMAIL_PASS` | Gmail app password | — |
| `RAZORPAY_KEY_ID` | Razorpay key id (test mode) | optional |
| `RAZORPAY_KEY_SECRET` | Razorpay secret | optional |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook secret | optional |
| `OPENAI_API_KEY` | OpenAI key (currently unused in Node) | optional |

Optional Phase 3 tunables:

| Variable | Default | Purpose |
|---|---|---|
| `QUESTIONS_TOTAL` | `14` | How many questions the Q&A loop generates per project — set to `3` for quick manual testing |
| `THUMBS_PER_QUESTION` | `8` | How many thumbnail candidates each question returns |

### 4. Run migrations

```bash
npx prisma migrate dev
```

This creates the `node` schema if missing, applies every migration in `prisma/migrations/`, and regenerates the Prisma Client. Re-run any time `schema.prisma` changes.

### 5. (Optional) Seed credit plans

If your dashboard needs the three default plans (Starter, Pro, Business), insert them manually via `psql`:

```sql
INSERT INTO node.credit_plans (name, credits, price, description, is_active) VALUES
  ('Starter',  25,  199,  'Starter pack',  true),
  ('Pro',      75,  499,  'Pro pack',      true),
  ('Business', 200, 1299, 'Business pack', true);
```

### 6. Start the server

```bash
npm run dev      # nodemon, hot reload
# or
npm start        # plain node
```

Default port is `5001` (set in `.env`). On boot you should see:

```
✅ Postgres connected via Prisma
Server running on http://localhost:5001
```

### 7. Verify

```bash
curl -i http://localhost:5001/api/profile
```

Expect a `401 Unauthorized` (you don't have a JWT yet) — that confirms the server is alive and the auth middleware is wired up.

---

## Project structure

```
docket-ai-backend-main/
├── server.js                  # Express entry — mounts middleware + routes
├── prisma/
│   ├── schema.prisma          # Source of truth for the `node` schema
│   └── migrations/            # Generated SQL migrations
├── src/
│   ├── config/
│   │   ├── db.js              # Prisma client instance
│   │   └── cloudinary.js
│   ├── constants/
│   │   ├── projectStatus.js   # Valid project lifecycle states
│   │   └── questions.js       # TOTAL_QUESTIONS, dummy Q&A skeleton data
│   ├── controllers/           # One file per route group
│   ├── middleware/
│   │   ├── auth.js            # protect() — JWT verification
│   │   └── upload.js          # Multer + Cloudinary upload helpers
│   └── routes/                # Express router files; mounted in server.js
└── scripts/                   # One-off scripts (e.g. legacy data migration)
```

---

## Common tasks

| Task | Command |
|---|---|
| Run dev server | `npm run dev` |
| Run prod | `npm start` |
| Apply migrations | `npx prisma migrate dev` |
| Reset DB (⚠️ destructive) | `npx prisma migrate reset` |
| Open Prisma Studio | `npx prisma studio` |
| Regenerate Prisma Client | `npx prisma generate` |
| Inspect a SQL migration | `cat prisma/migrations/<timestamp>_*/migration.sql` |

---

## Troubleshooting

**`Unknown field` errors from Prisma** — usually means `schema.prisma` changed but you haven't run `npx prisma migrate dev` (or at minimum `npx prisma generate`) to refresh the client.

**Audio uploads succeed but transcription never starts** — confirm `PYTHON_API_URL` points at a running Python backend, and that the Cloudinary URL of the uploaded audio is reachable from the Python service.

**PDF extraction stays in `processing`** — same root cause as above. Check the Node logs around `Python /document/process` and the Python logs around `process_document_task`.

**`P1000` / `P1001` from Prisma** — Postgres connection failure. Verify `DATABASE_URL` is correct and the DB is running (`pg_isready`).

**CORS errors in browser** — `CLIENT_URL` in `.env` must exactly match the frontend's origin (`http://localhost:5173` for Vite dev).

**JWT keeps rejecting** — `JWT_SECRET` was changed but you're still using an old token; clear `localStorage.token` in the browser.

---

## Database integration with the Python backend

Both services use the same Postgres database with isolated schemas:

| Service | Schema | Migration tool | Migration table |
|---|---|---|---|
| Node | `node` | Prisma | `node._prisma_migrations` |
| Python | `public` | Alembic | `public.alembic_version` |

Prisma is told this via `?schema=node` on `DATABASE_URL`. Migrations on either side never touch the other schema. If you need to cross-read (e.g. Node querying Python's `transcripts`), use a fully-qualified table name in raw SQL:

```js
await prisma.$queryRaw`SELECT extracted_text FROM public.documents WHERE id = ${id}`;
```

Do **not** point both tools at the same schema or they will fight over migration state.

---

## Security notes

- Never commit `.env` — it's already in `.gitignore`.
- Tokens are stored client-side in `localStorage`; if you change `JWT_SECRET`, all sessions invalidate.
- Cloudinary keys live in `.env`; uploads happen server-side via signed Multer streams.
- The Groq/OpenAI key checked into `app/core/config.py` of the Python service is a **leak** and should be rotated before any public deployment.
