# DocketAI Node Backend — API Reference

All routes are mounted under `/api/`. Default port is `5001`.

For setup and environment, see [`README.md`](./README.md).

---

## Conventions

- **Auth:** every route except `/api/auth/*` requires `Authorization: Bearer <jwt>`. The middleware is `src/middleware/auth.js::protect`. Failed auth returns `401` with `{ message }`.
- **Content type:** JSON for all bodies except file uploads, which use `multipart/form-data`.
- **Errors:** `{ message: string }` with appropriate HTTP status. Unhandled errors return `500` `{ message: 'Server error' }`.
- **Path params:** `:id`, `:workspaceId`, `:projectId`, `:audioId`, `:docId` are integers.
- **Pagination:** list endpoints take `page` (default 1) and `limit` (default 12, max 50) as query params; responses include `pagination: { total, page, limit, totalPages }`.

---

## Auth — `/api/auth`

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/register` | — | Create an account, send OTP |
| POST | `/login` | — | Login with email + password, returns JWT |
| POST | `/verify-otp` | — | Confirm email with OTP |
| POST | `/resend-otp` | — | Re-send OTP |
| POST | `/forgot-password` | — | Send password-reset OTP |
| POST | `/reset-password` | — | Reset password using OTP |
| GET | `/me` | ✓ | Current user profile |

**POST `/login`** → returns
```json
{ "token": "<jwt>", "user": { "id": 1, "first_name": "...", "email": "...", ... } }
```
Frontend stores `token` in `localStorage` and sends it as `Authorization: Bearer <token>` on every subsequent call.

**GET `/me`** → returns the full user record (id, names, email, phone, company_name, billing_info, gstin, credits, avatar_url, is_email_verified, created_at). Drives the auth-context user object on the frontend.

---

## Profile — `/api/profile`

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | Get current profile |
| PUT | `/` | Update profile fields (email is **read-only**) |
| POST | `/avatar` | Upload avatar image (multipart, field name `avatar`, 5 MB max, JPG/PNG/WebP) |

**PUT `/`** body:
```json
{ "first_name": "Jane", "last_name": "Doe", "phone": "9999999999", "company_name": "Acme", "billing_info": "...", "gstin": "..." }
```
Returns `{ message, user }` (full updated profile).

---

## Workspaces — `/api/workspaces`

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | List user's workspaces |
| POST | `/` | Create workspace `{ name, description?, icon? }` |
| PUT | `/:id` | Update |
| DELETE | `/:id` | Delete (cascades to projects, audio, documents) |

---

## Projects — `/api/projects`

### Project CRUD
| Method | Path | Purpose |
|---|---|---|
| GET | `/workspace/:workspaceId` | Paginated list under a workspace |
| POST | `/workspace/:workspaceId` | Create `{ name }` |
| GET | `/:id` | Get project (includes `audio_files[]` and `documents[]`) |
| DELETE | `/:id` | Delete (cascades) |
| PUT | `/:id/script` | Save `{ script_text, additional_notes }` |
| PUT | `/:id/status` | Update `{ status }` — must be one of `draft \| processing \| questions_ready \| in_progress \| completed \| failed` |

**GET `/:id`** response:
```json
{
  "id": 5,
  "workspace_id": 1,
  "name": "My Film",
  "script_text": "...",
  "additional_notes": null,
  "script_pdf_url": "https://res.cloudinary.com/...",
  "status": "questions_ready",
  "created_at": "...",
  "audio_files": [
    { "id": 12, "file_name": "intro.mp3", "audio_url": "...", "transcription_text": "...", "status": "completed", "created_at": "..." }
  ],
  "documents": [
    { "id": 7, "file_name": "outline.pdf", "pdf_url": "...", "extracted_text": "...", "status": "completed", "created_at": "..." }
  ]
}
```

### Audio uploads
| Method | Path | Purpose |
|---|---|---|
| POST | `/:id/upload-audio` | Upload one audio file (multipart, field `file`). Inserts a `project_audio` row in `pending` state. |
| GET | `/:id/audio` | List all audio files for the project |
| POST | `/:id/audio/:audioId/transcribe` | Kick off Python transcription. Returns `{ message, status, jobId }`. |
| GET | `/:id/audio/:audioId/transcription` | Poll transcription. Internally polls Python `/status/:jobId` and copies the result into the DB once `completed`. |

### PDF uploads (multi-PDF)
| Method | Path | Purpose |
|---|---|---|
| POST | `/:id/upload-pdf` | Upload one PDF (multipart, field `file`). Creates a `project_documents` row **and** synchronously triggers Python `/document/process` so extraction starts immediately. |
| GET | `/:id/documents` | List all PDFs for the project |
| GET | `/:id/documents/:docId/extraction` | Poll extraction. Reads Python `/status/:jobId` and copies `extracted_text` into the DB on completion. |
| DELETE | `/:id/documents/:docId` | Delete one PDF |

**POST `/:id/upload-pdf`** response:
```json
{ "message": "PDF uploaded", "documentId": 7, "url": "https://...", "fileName": "outline.pdf" }
```

**GET `/:id/documents/:docId/extraction`** response:
```json
{ "documentId": 7, "extracted_text": "Scene 1...", "status": "completed" }
```
Statuses: `pending \| processing \| completed \| failed`. Stop polling on `completed` or `failed`.

---

## Onboarding — `/api/onboarding`

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | Get the current user's onboarding answers |
| POST | `/` | Save / upsert `{ project_type, scenes_elements, ai_assistance, completed }` |

---

## Questions — `/api/projects/:projectId/questions`

The Q&A loop. Today the question generator returns **placeholder** data; the route shape is final and will be backed by the Python AI service later (see [Python `API.md`](../docket-ai-python-backend/API.md)).

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | List every question generated for the project (with thumbnails + saved selections) |
| POST | `/prep` | Prep the project for Q&A. Sets project status to `questions_ready`. |
| POST | `/next` | Generate the next sequential question + thumbnail candidates. Returns `{ done: true }` once `TOTAL_QUESTIONS` is reached. |
| POST | `/` | Save user's answer + thumbnail selection for one question |

**GET `/`** response:
```json
{
  "questions": [
    {
      "id": 1, "project_id": 5, "question_order": 1, "question": "What lighting tone fits this scene?",
      "thumbnails": [{ "id": "thumb_1_1", "url": "/assets/project/AI-Image.jpg" }, ...],
      "selected_thumbnails": ["thumb_1_3"],
      "status": "answered", "generated_at": "...", "created_at": "..."
    }
  ],
  "total_questions": 14,
  "project_status": "in_progress"
}
```

**POST `/next`** response:
```json
{
  "id": 9, "question_order": 4,
  "question": "What color grading style do you prefer?",
  "subtitle": "Color grading sets the overall visual aesthetic of your video",
  "thumbnails": [{ "id": "thumb_4_1", "url": "..." }, ...],
  "total_questions": 14,
  "done": false
}
```
When `done: true` is returned, the user has answered all `TOTAL_QUESTIONS`; navigate them to Preview / Export.

**POST `/`** body:
```json
{ "question_order": 4, "answer": "thumb_4_2,thumb_4_5", "selected_thumbnails": ["thumb_4_2", "thumb_4_5"] }
```

---

## Credits & payments — `/api/credits`

| Method | Path | Purpose |
|---|---|---|
| GET | `/plans` | List active credit plans (public, no auth) |
| GET | `/usage` | Credit summary — `{ total_purchased, total_spent, credits_left }` |
| POST | `/deduct` | Spend credits — body `{ amount, action, project_id? }`. Atomic; `402` on insufficient balance |
| POST | `/order` | Start a Razorpay order — returns `{ order_id, amount, currency, key_id, plan, is_mock }` |
| POST | `/verify` | Verify Razorpay payment signature, credit the account (idempotent) |
| GET | `/history` | Paginated credit ledger (credits + debits) |
| GET | `/payments` | Paginated Razorpay payment history |
| POST | `/webhook` | Razorpay webhook receiver (no auth, signature-verified) |

**Deducting credits from the frontend.** Call `POST /api/credits/deduct` at the moment a credit-consuming action succeeds (scene generation, profiling, export, …):

```jsonc
// Request
{ "amount": 5, "action": "Scene generation", "project_id": 12 }
// 200
{ "message": "Credits deducted", "transaction_id": 87, "credits_deducted": 5, "credits_left": 45 }
// 402 — not enough credits
{ "message": "Insufficient credits", "credits_left": 3, "credits_required": 5 }
```

The deduction is atomic and concurrency-safe, so the balance can never go negative even under simultaneous requests.

---

## Wishlist — `/api/wishlist`

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | List saved/wishlisted items for the user |
| POST | `/` | Add an item `{ project_id, image_url?, image_index?, question_id?, tags? }` |
| DELETE | `/:id` | Remove |

---

## Project lifecycle (status flow)

```
draft ──submit──▶ processing ──prep done──▶ questions_ready
                                                 │
                                                 ▼
                                            in_progress  ◀──┐
                                                 │           │ each /questions/next + answer
                                                 ▼           │
                                            completed       │
```

`failed` is reachable from `processing` if Python prep fails irrecoverably.

---

## Rate limits

Configured in `server.js`:

- `/api/auth/login`, `/api/auth/register` — 10 req per 15 min per IP
- `/api/auth/resend-otp`, `/api/auth/forgot-password` — 5 req per 10 min per IP

429 returns `{ message: 'Too many requests' }`.

---

## Adding a new endpoint

1. Add a handler in `src/controllers/<group>.controller.js`.
2. Export it and reference from `src/routes/<group>.routes.js`.
3. If new — mount the router in `server.js` (`app.use('/api/<group>', <group>Routes)`).
4. Wrap with `protect` middleware unless intentionally public.
5. If the handler touches new columns, update `prisma/schema.prisma` and run `npx prisma migrate dev --name <descriptive_name>`.
6. Document the shape here.
