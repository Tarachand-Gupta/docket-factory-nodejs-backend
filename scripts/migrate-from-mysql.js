// One-shot data migration: MySQL TSV dumps → Postgres via Prisma.
// Reads /tmp/docket_dump/<table>.tsv files produced from `mysql -B -e "SELECT * ..."`.
// Run once after `prisma migrate dev` has created the empty Postgres tables.

const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const DUMP_DIR = '/tmp/docket_dump';

const parseTsv = (file) => {
  const text = fs.readFileSync(path.join(DUMP_DIR, file), 'utf8');
  const lines = text.split('\n').filter(Boolean);
  if (lines.length === 0) return [];
  const headers = lines[0].split('\t');
  return lines.slice(1).map(line => {
    const cells = line.split('\t');
    const row = {};
    headers.forEach((h, i) => { row[h] = cells[i]; });
    return row;
  });
};

const isNull = (v) => v === undefined || v === null || v === 'NULL' || v === '\\N';
const str = (v) => isNull(v) ? null : v;
const int = (v) => isNull(v) ? null : parseInt(v, 10);
const bool = (v) => isNull(v) ? null : v === '1' || v === 'true';
const dec = (v) => isNull(v) ? null : v; // Prisma accepts string/number for Decimal
const date = (v) => isNull(v) ? null : new Date(v.replace(' ', 'T') + 'Z');

const TABLES = [
  ['credit_plans', 'creditPlan', (r) => ({
    id: int(r.id), name: r.name, credits: dec(r.credits), price: dec(r.price),
    description: str(r.description), is_active: bool(r.is_active),
    created_at: date(r.created_at),
  })],
  ['users', 'user', (r) => ({
    id: int(r.id), first_name: r.first_name, last_name: r.last_name, email: r.email,
    phone: str(r.phone), company_name: str(r.company_name), password: r.password,
    is_email_verified: bool(r.is_email_verified), is_phone_verified: bool(r.is_phone_verified),
    credits: dec(r.credits), avatar_url: str(r.avatar_url),
    created_at: date(r.created_at), updated_at: date(r.updated_at),
  })],
  ['otps', 'otp', (r) => ({
    id: int(r.id), user_id: int(r.user_id), otp: r.otp, type: r.type,
    expires_at: date(r.expires_at), used: bool(r.used), created_at: date(r.created_at),
  })],
  ['onboarding', 'onboarding', (r) => ({
    id: int(r.id), user_id: int(r.user_id), project_type: str(r.project_type),
    scenes_elements: str(r.scenes_elements), ai_assistance: str(r.ai_assistance),
    completed: bool(r.completed), created_at: date(r.created_at),
  })],
  ['workspaces', 'workspace', (r) => ({
    id: int(r.id), user_id: int(r.user_id), name: r.name, description: str(r.description),
    created_at: date(r.created_at), updated_at: date(r.updated_at),
  })],
  ['projects', 'project', (r) => ({
    id: int(r.id), workspace_id: int(r.workspace_id), user_id: int(r.user_id),
    name: r.name, script_text: str(r.script_text), additional_notes: str(r.additional_notes),
    transcription_text: str(r.transcription_text), script_pdf_url: str(r.script_pdf_url),
    audio_url: str(r.audio_url), status: r.status,
    created_at: date(r.created_at), updated_at: date(r.updated_at),
  })],
  ['project_questions', 'projectQuestion', (r) => ({
    id: int(r.id), project_id: int(r.project_id), question: r.question,
    answer: str(r.answer), question_order: int(r.question_order),
    created_at: date(r.created_at),
  })],
  ['payments', 'payment', (r) => ({
    id: int(r.id), user_id: int(r.user_id),
    razorpay_order_id: str(r.razorpay_order_id), razorpay_payment_id: str(r.razorpay_payment_id),
    plan_name: str(r.plan_name), amount: dec(r.amount), credits_purchased: dec(r.credits_purchased),
    payment_method: str(r.payment_method), status: r.status, created_at: date(r.created_at),
  })],
  ['project_audio', 'projectAudio', (r) => ({
    id: int(r.id), project_id: int(r.project_id), user_id: int(r.user_id),
    file_name: str(r.file_name), audio_url: r.audio_url,
    transcription_text: str(r.transcription_text), python_job_id: str(r.python_job_id),
    status: r.status, created_at: date(r.created_at), updated_at: date(r.updated_at),
  })],
];

// Sequence names Postgres assigns to SERIAL-style PKs; auto-derived from table_column_seq pattern.
const seqFor = (table, col = 'id') => `node."${table}_${col}_seq"`;

(async () => {
  for (const [tsv, model, mapper] of TABLES) {
    const file = `${tsv}.tsv`;
    if (!fs.existsSync(path.join(DUMP_DIR, file))) {
      console.log(`skip ${tsv} — no dump file`);
      continue;
    }
    const rows = parseTsv(file).map(mapper);
    if (rows.length === 0) { console.log(`${tsv}: 0 rows`); continue; }

    // Wipe target table then bulk insert preserving ids.
    await prisma.$executeRawUnsafe(`TRUNCATE node."${tsv}" RESTART IDENTITY CASCADE`);
    const result = await prisma[model].createMany({ data: rows });

    // Bump sequence past the highest imported id so new INSERTs don't collide.
    const maxId = Math.max(...rows.map(r => r.id));
    await prisma.$executeRawUnsafe(`SELECT setval('${seqFor(tsv)}', ${maxId})`);

    console.log(`${tsv}: imported ${result.count} rows (seq → ${maxId})`);
  }
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
