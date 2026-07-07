const { prisma } = require('../config/db');
const {
  TOTAL_QUESTIONS,
  THUMBS_PER_QUESTION,
  DUMMY_THUMBNAIL_URL,
  DUMMY_QUESTION_POOL,
} = require('../constants/questions');
const { computeScenes } = require('./scenes.controller');

// Matches fetched per question from the ranked reference bank. The UI shows
// them 10 at a time ("Load more matches" pages deeper into this list).
const MATCHES_PER_QUESTION = parseInt(process.env.MATCHES_PER_QUESTION || '50', 10);

const ownProject = (id, userId) =>
  prisma.project.findFirst({ where: { id: Number(id), user_id: userId }, select: { id: true, status: true } });

// ── GET /api/projects/:projectId/questions ─────────────────────────
// Returns every question generated so far for this project, including
// the thumbnail set and any selections the user already made.
const getQuestions = async (req, res) => {
  try {
    const project = await ownProject(req.params.projectId, req.user.id);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const rows = await prisma.projectQuestion.findMany({
      where: { project_id: project.id },
      orderBy: { question_order: 'asc' },
    });
    res.json({
      questions: rows,
      // Once prep has materialised the real questions, the row count is the
      // source of truth (TOTAL_QUESTIONS is only the pre-prep default).
      total_questions: rows.length > 0 ? rows.length : TOTAL_QUESTIONS,
      project_status: project.status,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── POST /api/projects/:projectId/questions/prep ───────────────────
// Materialise the full 14-question selection flow from the real RAG pipeline:
// one ProjectQuestion row per creative parameter, each carrying the deep
// ranked match list (up to MATCHES_PER_QUESTION) in its `thumbnails` JSON:
//   { name, intent, matches: [{ reference_id, title, thumbnail_url,
//     description, tags, score, cosine_score, param_cosine, content_cosine,
//     quadrant_match, axis_overlap, quadrant_affinity, below_gate }, ...] }
// Idempotent: if rows already exist (and ?refresh isn't set) they're kept.
const prepQuestions = async (req, res) => {
  try {
    const project = await prisma.project.findFirst({
      where: { id: Number(req.params.projectId), user_id: req.user.id },
      select: { id: true, status: true, workspace_id: true, script_text: true },
    });
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const existing = await prisma.projectQuestion.count({ where: { project_id: project.id } });
    if (existing > 0 && !req.query.refresh) {
      return res.json({ status: 'questions_ready', total_questions: existing });
    }

    const scenes = await computeScenes(project, req.user.id, MATCHES_PER_QUESTION, {
      refresh: !!req.query.refresh,
    });
    const params = scenes.parameters || [];
    if (params.length === 0) {
      return res.status(502).json({ message: 'Scene pipeline returned no parameters.' });
    }

    // Rebuild the question rows from scratch (refresh) or first-time create.
    await prisma.projectQuestion.deleteMany({ where: { project_id: project.id } });
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      await prisma.projectQuestion.create({
        data: {
          project_id: project.id,
          question: p.question || p.name.replace(/_/g, ' '),
          question_order: i + 1,
          thumbnails: {
            name: p.name,
            intent: p.inferred_intent || '',
            matches: p.matches || [],
          },
          status: 'pending_answer',
          generated_at: new Date(),
        },
      });
    }

    await prisma.project.update({
      where: { id: project.id },
      data: { status: 'in_progress' },
    });
    res.json({ status: 'questions_ready', total_questions: params.length });
  } catch (err) {
    console.error('prepQuestions failed:', err.message);
    res.status(err.status || 500).json({
      message: err.status === 400 ? err.message : 'Failed to prepare questions. Please try again.',
      detail: err.message,
    });
  }
};

// ── POST /api/projects/:projectId/questions/next ───────────────────
// Generate the next question (sequentially) for this project. Each call
// produces one question + a set of candidate thumbnails. The real flow
// will pass the user's prior answers as additional context to the RAG
// step — for now we just return placeholder data.
const nextQuestion = async (req, res) => {
  try {
    const project = await ownProject(req.params.projectId, req.user.id);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const existing = await prisma.projectQuestion.count({ where: { project_id: project.id } });
    if (existing >= TOTAL_QUESTIONS) {
      await prisma.project.update({
        where: { id: project.id },
        data: { status: 'completed' },
      });
      return res.json({ done: true, total_questions: TOTAL_QUESTIONS });
    }

    const order = existing + 1;
    const template = DUMMY_QUESTION_POOL[(order - 1) % DUMMY_QUESTION_POOL.length];
    const thumbnails = Array.from({ length: THUMBS_PER_QUESTION }, (_, i) => ({
      id: `thumb_${order}_${i + 1}`,
      url: DUMMY_THUMBNAIL_URL,
    }));

    const created = await prisma.projectQuestion.create({
      data: {
        project_id: project.id,
        question: template.question,
        question_order: order,
        thumbnails,
        status: 'pending_answer',
        generated_at: new Date(),
      },
    });

    // Bump the project to 'in_progress' the moment the user has something to act on.
    if (project.status !== 'in_progress') {
      await prisma.project.update({
        where: { id: project.id },
        data: { status: 'in_progress' },
      });
    }

    res.json({
      id: created.id,
      question: created.question,
      subtitle: template.subtitle,
      question_order: created.question_order,
      thumbnails,
      total_questions: TOTAL_QUESTIONS,
      done: false,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── POST /api/projects/:projectId/questions ────────────────────────
// Save the user's answer + thumbnail selection for a question. Upserts
// on (project_id, question_order) so it works whether the question was
// pre-generated by /questions/next or saved straight from the legacy UI.
const saveQuestion = async (req, res) => {
  try {
    const { question, answer, question_order, selected_thumbnails } = req.body;
    const project = await ownProject(req.params.projectId, req.user.id);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const existing = await prisma.projectQuestion.findFirst({
      where: { project_id: project.id, question_order: Number(question_order) },
      select: { id: true },
    });

    const data = {
      answer,
      status: 'answered',
    };
    if (question !== undefined) data.question = question;
    if (selected_thumbnails !== undefined) data.selected_thumbnails = selected_thumbnails;

    if (existing) {
      await prisma.projectQuestion.update({
        where: { id: existing.id },
        data,
      });
    } else {
      await prisma.projectQuestion.create({
        data: {
          project_id: project.id,
          question: question ?? '',
          question_order: Number(question_order),
          ...data,
        },
      });
    }

    // If this answer completed the set, mark the project completed.
    const [answeredCount, totalCount] = await Promise.all([
      prisma.projectQuestion.count({ where: { project_id: project.id, status: 'answered' } }),
      prisma.projectQuestion.count({ where: { project_id: project.id } }),
    ]);
    const total = totalCount > 0 ? totalCount : TOTAL_QUESTIONS;
    if (answeredCount >= total) {
      await prisma.project.update({
        where: { id: project.id },
        data: { status: 'completed' },
      });
    }

    res.json({ message: 'Question saved', answered: answeredCount, total });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { getQuestions, prepQuestions, nextQuestion, saveQuestion };
