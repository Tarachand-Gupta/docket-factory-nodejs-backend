const { prisma } = require('../config/db');
const OpenAI = require('openai');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const getProjects = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 12);
    const offset = (page - 1) * limit;

    const where = { workspace_id: Number(req.params.workspaceId), user_id: req.user.id };
    const [total, rows] = await Promise.all([
      prisma.project.count({ where }),
      prisma.project.findMany({
        where,
        orderBy: { created_at: 'desc' },
        take: limit, skip: offset,
      }),
    ]);

    res.json({
      data: rows,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const createProject = async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) return res.status(400).json({ message: 'Project name is required' });

    const ws = await prisma.workspace.findFirst({
      where: { id: Number(req.params.workspaceId), user_id: req.user.id },
      select: { id: true },
    });
    if (!ws) return res.status(404).json({ message: 'Workspace not found' });

    const project = await prisma.project.create({
      data: { workspace_id: ws.id, user_id: req.user.id, name },
    });
    res.status(201).json(project);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const getProject = async (req, res) => {
  try {
    const project = await prisma.project.findFirst({
      where: { id: Number(req.params.id), user_id: req.user.id },
    });
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const [audioFiles, documents] = await Promise.all([
      prisma.projectAudio.findMany({
        where: { project_id: project.id },
        orderBy: { created_at: 'desc' },
        select: {
          id: true, file_name: true, audio_url: true, transcription_text: true,
          status: true, created_at: true,
        },
      }),
      prisma.projectDocument.findMany({
        where: { project_id: project.id },
        orderBy: { created_at: 'desc' },
        select: {
          id: true, file_name: true, pdf_url: true, extracted_text: true,
          status: true, created_at: true,
        },
      }),
    ]);

    res.json({ ...project, audio_files: audioFiles, documents });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const uploadScript = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

    // Verify ownership before inserting — updateMany doesn't apply to the create path.
    const project = await prisma.project.findFirst({
      where: { id: Number(req.params.id), user_id: req.user.id },
      select: { id: true, workspace_id: true },
    });
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const doc = await prisma.projectDocument.create({
      data: {
        project_id: project.id,
        user_id: req.user.id,
        file_name: req.file.originalname,
        pdf_url: req.file.path,
      },
    });

    // Keep legacy single-PDF column pointing at the most recent upload for back-compat
    // with older code paths until they're migrated to use project_documents directly.
    await prisma.project.update({
      where: { id: project.id },
      data: { script_pdf_url: req.file.path },
    });

    // Kick off extraction in Python. We await for the job_id so the row is
    // marked 'processing' before the client starts polling. If Python is
    // unreachable, surface that as a 'failed' status rather than leaving the
    // row stuck on 'pending' — the client uses status to decide when to stop polling.
    try {
      const pythonApiUrl = process.env.PYTHON_API_URL || 'http://localhost:8000/api/v1';
      const response = await fetch(`${pythonApiUrl}/document/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: String(project.workspace_id),
          file_url: req.file.path,
          enable_scene_segmentation: false,
          request_id: `doc_${doc.id}`,
        }),
      });
      if (!response.ok) throw new Error(`Python /document/process failed: ${response.statusText}`);

      const { job_id } = await response.json();
      await prisma.projectDocument.update({
        where: { id: doc.id },
        data: { status: 'processing', python_job_id: job_id },
      });
    } catch (extractionErr) {
      console.error('Document extraction trigger failed:', extractionErr.message);
      await prisma.projectDocument.update({
        where: { id: doc.id },
        data: { status: 'failed' },
      });
    }

    res.json({
      message: 'PDF uploaded',
      documentId: doc.id,
      url: req.file.path,
      fileName: req.file.originalname,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Read PDF extraction status, polling Python service if still processing ──
const getDocumentExtraction = async (req, res) => {
  try {
    const { id, docId } = req.params;
    const doc = await prisma.projectDocument.findFirst({
      where: { id: Number(docId), project_id: Number(id), user_id: req.user.id },
      select: { id: true, extracted_text: true, status: true, python_job_id: true },
    });
    if (!doc) return res.status(404).json({ message: 'Document not found' });

    let { extracted_text, status, python_job_id } = doc;

    if (status === 'processing' && python_job_id) {
      try {
        const pythonApiUrl = process.env.PYTHON_API_URL || 'http://localhost:8000/api/v1';
        const response = await fetch(`${pythonApiUrl}/status/${python_job_id}`);
        if (response.ok) {
          const jobData = await response.json();
          if (jobData.status === 'completed' && jobData.result) {
            extracted_text = jobData.result.extracted_text || '';
            status = 'completed';
            await prisma.projectDocument.update({
              where: { id: doc.id },
              data: { extracted_text, status },
            });
          } else if (jobData.status === 'failed' || jobData.status === 'error') {
            status = 'failed';
            await prisma.projectDocument.update({ where: { id: doc.id }, data: { status } });
          }
        }
      } catch (pollErr) {
        console.error('Error polling Python /status:', pollErr.message);
      }
    }

    res.json({
      documentId: doc.id,
      extracted_text: extracted_text || null,
      status,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const getProjectDocuments = async (req, res) => {
  try {
    const rows = await prisma.projectDocument.findMany({
      where: { project_id: Number(req.params.id), user_id: req.user.id },
      orderBy: { created_at: 'desc' },
    });
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const deleteProjectDocument = async (req, res) => {
  try {
    const { id, docId } = req.params;
    await prisma.projectDocument.deleteMany({
      where: { id: Number(docId), project_id: Number(id), user_id: req.user.id },
    });
    res.json({ message: 'Document deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const uploadAudioFile = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

    const audio = await prisma.projectAudio.create({
      data: {
        project_id: Number(req.params.id),
        user_id: req.user.id,
        file_name: req.file.originalname,
        audio_url: req.file.path,
      },
    });

    res.json({
      message: 'Audio uploaded',
      audioId: audio.id,
      url: req.file.path,
      fileName: req.file.originalname,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const getProjectAudio = async (req, res) => {
  try {
    const rows = await prisma.projectAudio.findMany({
      where: { project_id: Number(req.params.id), user_id: req.user.id },
      orderBy: { created_at: 'desc' },
    });
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const updateScriptText = async (req, res) => {
  try {
    const { script_text, additional_notes } = req.body;
    await prisma.project.updateMany({
      where: { id: Number(req.params.id), user_id: req.user.id },
      data: { script_text: script_text ?? null, additional_notes: additional_notes ?? null },
    });
    res.json({ message: 'Script saved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const updateProjectStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const { VALID_PROJECT_STATUSES } = require('../constants/projectStatus');
    if (!VALID_PROJECT_STATUSES.includes(status))
      return res.status(400).json({ message: 'Invalid status' });

    await prisma.project.updateMany({
      where: { id: Number(req.params.id), user_id: req.user.id },
      data: { status },
    });
    res.json({ message: 'Status updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const deleteProject = async (req, res) => {
  try {
    await prisma.project.deleteMany({
      where: { id: Number(req.params.id), user_id: req.user.id },
    });
    res.json({ message: 'Project deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Transcribe a specific audio file via the Python service ──
const transcribeAudio = async (req, res) => {
  try {
    const { id, audioId } = req.params;

    const audio = await prisma.projectAudio.findFirst({
      where: { id: Number(audioId), project_id: Number(id), user_id: req.user.id },
      include: { project: { select: { workspace_id: true } } },
    });
    if (!audio) return res.status(404).json({ message: 'Audio file not found' });

    if (audio.transcription_text) {
      return res.json({ transcription: audio.transcription_text, status: 'completed' });
    }

    const pythonApiUrl = process.env.PYTHON_API_URL || 'http://localhost:8000/api/v1';
    const response = await fetch(`${pythonApiUrl}/audio/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace_id: String(audio.project.workspace_id),
        audio_urls: [audio.audio_url],
        request_id: `audio_${audioId}`,
      }),
    });
    if (!response.ok) throw new Error(`Python API failed: ${response.statusText}`);

    const { job_id } = await response.json();

    await prisma.projectAudio.update({
      where: { id: audio.id },
      data: { status: 'processing', python_job_id: job_id },
    });

    res.json({ message: 'Transcription started', status: 'processing', jobId: job_id });
  } catch (err) {
    console.error('Transcription initiation error:', err);
    res.status(500).json({ message: 'Failed to start transcription', error: err.message });
  }
};

// ── Read transcription status, polling Python service if still processing ──
const getTranscription = async (req, res) => {
  try {
    const { id, audioId } = req.params;
    const audio = await prisma.projectAudio.findFirst({
      where: { id: Number(audioId), project_id: Number(id), user_id: req.user.id },
      select: { id: true, transcription_text: true, status: true, python_job_id: true },
    });
    if (!audio) return res.status(404).json({ message: 'Audio not found' });

    let { transcription_text, status, python_job_id } = audio;

    if (status === 'processing' && python_job_id) {
      try {
        const pythonApiUrl = process.env.PYTHON_API_URL || 'http://localhost:8000/api/v1';
        const response = await fetch(`${pythonApiUrl}/status/${python_job_id}`);
        if (response.ok) {
          const jobData = await response.json();
          if (jobData.status === 'completed' && jobData.result) {
            transcription_text = jobData.result.text;
            status = 'completed';
            await prisma.projectAudio.update({
              where: { id: audio.id },
              data: { transcription_text, status },
            });
          } else if (jobData.status === 'failed' || jobData.status === 'error') {
            status = 'failed';
            await prisma.projectAudio.update({ where: { id: audio.id }, data: { status } });
          }
        }
      } catch (pollErr) {
        console.error('Error polling Python service:', pollErr.message);
      }
    }

    res.json({
      transcription: transcription_text || null,
      status: transcription_text ? 'completed' : status,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  getProjects, createProject, getProject,
  uploadScript, uploadAudioFile, getProjectAudio,
  getProjectDocuments, deleteProjectDocument, getDocumentExtraction,
  updateScriptText, updateProjectStatus, deleteProject,
  transcribeAudio, getTranscription,
};
