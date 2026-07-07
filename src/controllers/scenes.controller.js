// Scene suggestion — the real RAG output surfaced to the frontend.
//
// This is the bridge that was previously missing: it takes a project's script
// (the extracted PDF text, or the pasted script) plus the director's saved
// personality profile, and asks the Python service to retrieve + re-rank the
// reference bank (POST /scene/suggest). The director's profile biases the
// ranking because we call Python with the SAME user_id used at profiling time
// (personality.controller submits with String(req.user.id)).
//
// Flow (server-side, reusing the proven async-job endpoints):
//   1. POST /document/process { raw_text }  -> document_id   (fast: no PDF fetch)
//   2. POST /scene/suggest    { user_id, document_id, top_k } -> 14 params × matches
// Results are cached in memory per project so re-opening Preview is instant.

const { prisma } = require('../config/db');

const PYTHON_API_URL = process.env.PYTHON_API_URL || 'http://localhost:8000/api/v1';

// Demo-grade cache (cleared on restart). Keyed by project id; invalidated when
// the script text or top_k changes.
const sceneCache = new Map(); // projectId -> { result, key }

const cacheKey = (text, topK) => {
  let h = 0;
  const s = `${text}|${topK}`;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return String(h);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postJson(path, body) {
  const r = await fetch(`${PYTHON_API_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const detail = await r.text().catch(() => r.statusText);
    throw new Error(`Python ${path} failed: ${detail}`);
  }
  return r.json();
}

async function pollJob(jobId, { timeoutMs = 90000, intervalMs = 1500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await fetch(`${PYTHON_API_URL}/status/${jobId}`);
    if (r.ok) {
      const data = await r.json();
      if (data.status === 'completed') return data.result;
      if (data.status === 'failed' || data.status === 'error') {
        throw new Error(data.result?.error || `Python job ${jobId} failed`);
      }
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for Python job ${jobId}`);
}

// Resolve the script text for a project (latest extracted PDF, else pasted script).
async function getProjectScript(projectId) {
  const doc = await prisma.projectDocument.findFirst({
    where: { project_id: projectId, status: 'completed', NOT: { extracted_text: null } },
    orderBy: { created_at: 'desc' },
    select: { extracted_text: true },
  });
  return doc?.extracted_text || null;
}

// Compute (or serve cached) scene suggestions for a project. Reused by the
// Preview scenes endpoint AND by questions/prep (which materialises the
// 14-question selection flow from the same ranked results).
async function computeScenes(project, userId, topK, { refresh = false } = {}) {
  const scriptText = ((await getProjectScript(project.id)) || project.script_text || '').trim();
  if (!scriptText) {
    const err = new Error('No script found for this project. Upload a PDF or add script text first.');
    err.status = 400;
    throw err;
  }

  const key = cacheKey(scriptText, topK);
  const cached = sceneCache.get(project.id);
  if (!refresh && cached && cached.key === key) {
    return { ...cached.result, cached: true };
  }

  // 1) Materialise a Python Document from the raw script text.
  const docJob = await postJson('/document/process', {
    raw_text: scriptText,
    workspace_id: String(project.workspace_id),
    request_id: `scenes_doc_${project.id}`,
  });
  const docResult = await pollJob(docJob.job_id, { timeoutMs: 60000 });
  const documentId = docResult.document_id;

  // 2) Retrieve + re-rank the reference bank, biased by the director profile.
  const sceneJob = await postJson('/scene/suggest', {
    user_id: String(userId),
    document_id: documentId,
    top_k: topK,
    request_id: `scenes_${project.id}`,
  });
  const sceneResult = await pollJob(sceneJob.job_id, { timeoutMs: 90000 });

  sceneCache.set(project.id, { result: sceneResult, key });
  return { ...sceneResult, cached: false };
}

// ── GET /api/projects/:id/scenes?refresh=1&top_k=10 ────────────────
const getProjectScenes = async (req, res) => {
  try {
    const project = await prisma.project.findFirst({
      where: { id: Number(req.params.id), user_id: req.user.id },
      select: { id: true, workspace_id: true, script_text: true },
    });
    if (!project) return res.status(404).json({ message: 'Project not found' });

    // Up to 50 per parameter — the deep ranking that Load More pages through.
    const topK = Math.min(50, Math.max(1, parseInt(req.query.top_k, 10) || 4));
    const result = await computeScenes(project, req.user.id, topK, { refresh: !!req.query.refresh });
    res.json(result);
  } catch (err) {
    console.error('Scene suggestion failed:', err.message);
    res.status(err.status || 502).json({
      message: err.status === 400 ? err.message : 'Scene generation is unavailable right now. Please try again.',
      detail: err.message,
    });
  }
};

module.exports = { getProjectScenes, computeScenes };
