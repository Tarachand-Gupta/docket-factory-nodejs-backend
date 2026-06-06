// Director Profiling (personality) proxy.
//
// The whole profiling pipeline lives in the Python service (question bank,
// letter→Enneagram arithmetic, AI synthesis). Node's only job here is to be the
// authenticated edge: forward the question bank, inject the JWT user id on
// submit (so the frontend never has to send it), and relay job status.
//
// Mirrors the proxy pattern already used for PDF extraction / audio in
// project.controller.js.

const PYTHON_API_URL = process.env.PYTHON_API_URL || 'http://localhost:8000/api/v1';

// ── GET /api/personality/questions ─────────────────────────────────
// Serve the backend-owned 20-question onboarding bank (quadrant tags are
// already stripped server-side by Python).
const getPersonalityQuestions = async (req, res) => {
  try {
    const response = await fetch(`${PYTHON_API_URL}/user/personality/questions`);
    if (!response.ok) {
      throw new Error(`Python /user/personality/questions failed: ${response.statusText}`);
    }
    const data = await response.json();
    res.json(data);
  } catch (err) {
    console.error('Failed to fetch personality questions:', err.message);
    res.status(502).json({ message: 'Profiling service unavailable. Please try again.' });
  }
};

// ── POST /api/personality ──────────────────────────────────────────
// Kick off scoring + synthesis. The frontend sends only the answers; we
// attach the authenticated user id and return the Python job id to poll.
const submitPersonality = async (req, res) => {
  try {
    const { responses, creative_text } = req.body;

    if (!Array.isArray(responses) || responses.length === 0) {
      return res.status(400).json({ message: 'responses must be a non-empty array' });
    }

    const response = await fetch(`${PYTHON_API_URL}/user/personality`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: String(req.user.id),
        responses,
        creative_text: creative_text ?? null,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => response.statusText);
      throw new Error(`Python /user/personality failed: ${detail}`);
    }

    const data = await response.json(); // { job_id, status }
    res.json(data);
  } catch (err) {
    console.error('Failed to submit personality answers:', err.message);
    res.status(502).json({ message: 'Could not start profiling. Please try again.' });
  }
};

// ── GET /api/personality/status/:jobId ─────────────────────────────
// Relay the async job status (and result once completed). Same job store
// the document/audio flows poll.
const getPersonalityStatus = async (req, res) => {
  try {
    const response = await fetch(`${PYTHON_API_URL}/status/${req.params.jobId}`);
    if (response.status === 404) {
      return res.status(404).json({ message: 'Job not found' });
    }
    if (!response.ok) {
      throw new Error(`Python /status failed: ${response.statusText}`);
    }
    const data = await response.json(); // { job_id, status, result }
    res.json(data);
  } catch (err) {
    console.error('Failed to poll personality status:', err.message);
    res.status(502).json({ message: 'Could not check profiling status. Please try again.' });
  }
};

module.exports = { getPersonalityQuestions, submitPersonality, getPersonalityStatus };
