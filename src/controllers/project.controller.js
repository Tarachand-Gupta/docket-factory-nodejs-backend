const { pool } = require('../config/db');
const OpenAI = require('openai');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const getProjects = async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 12);
    const offset = (page - 1) * limit;

    const [[{ total }]] = await pool.query(
      'SELECT COUNT(*) as total FROM projects WHERE workspace_id = ? AND user_id = ?',
      [req.params.workspaceId, req.user.id]
    );

    const [rows] = await pool.query(
      'SELECT * FROM projects WHERE workspace_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?',
      [req.params.workspaceId, req.user.id, limit, offset]
    );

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

    const [ws] = await pool.query(
      'SELECT id FROM workspaces WHERE id = ? AND user_id = ?',
      [req.params.workspaceId, req.user.id]
    );
    if (ws.length === 0)
      return res.status(404).json({ message: 'Workspace not found' });

    const [result] = await pool.query(
      'INSERT INTO projects (workspace_id, user_id, name) VALUES (?, ?, ?)',
      [req.params.workspaceId, req.user.id, name]
    );

    const [rows] = await pool.query('SELECT * FROM projects WHERE id = ?', [result.insertId]);
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const getProject = async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM projects WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (rows.length === 0)
      return res.status(404).json({ message: 'Project not found' });
    
    const project = rows[0];

    // Fetch associated audio files
    const [audioFiles] = await pool.query(
      'SELECT id, file_name, audio_url, transcription_text, status, created_at FROM project_audio WHERE project_id = ? ORDER BY created_at DESC',
      [req.params.id]
    );

    project.audio_files = audioFiles;
    res.json(project);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const uploadScript = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
    await pool.query(
      'UPDATE projects SET script_pdf_url = ? WHERE id = ? AND user_id = ?',
      [req.file.path, req.params.id, req.user.id]
    );
    res.json({ message: 'PDF uploaded', url: req.file.path });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const uploadAudioFile = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
    
    const [result] = await pool.query(
      'INSERT INTO project_audio (project_id, user_id, file_name, audio_url) VALUES (?, ?, ?, ?)',
      [req.params.id, req.user.id, req.file.originalname, req.file.path]
    );

    res.json({ 
      message: 'Audio uploaded', 
      audioId: result.insertId,
      url: req.file.path,
      fileName: req.file.originalname 
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const getProjectAudio = async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM project_audio WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC',
      [req.params.id, req.user.id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const updateScriptText = async (req, res) => {
  try {
    const { script_text, additional_notes } = req.body;
    await pool.query(
      'UPDATE projects SET script_text = ?, additional_notes = ? WHERE id = ? AND user_id = ?',
      [script_text ?? null, additional_notes ?? null, req.params.id, req.user.id]
    );
    res.json({ message: 'Script saved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const updateProjectStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const valid = ['draft', 'processing', 'completed', 'failed'];
    if (!valid.includes(status))
      return res.status(400).json({ message: 'Invalid status' });

    await pool.query(
      'UPDATE projects SET status = ? WHERE id = ? AND user_id = ?',
      [status, req.params.id, req.user.id]
    );
    res.json({ message: 'Status updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const deleteProject = async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM projects WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    res.json({ message: 'Project deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Transcribe specific audio file using Python Transcription Service ──
const transcribeAudio = async (req, res) => {
  try {
    const { id, audioId } = req.params;

    // Fetch audio details and workspace_id
    const [rows] = await pool.query(
      `SELECT pa.*, p.workspace_id 
       FROM project_audio pa 
       JOIN projects p ON pa.project_id = p.id 
       WHERE pa.id = ? AND pa.project_id = ? AND pa.user_id = ?`,
      [audioId, id, req.user.id]
    );
    
    if (rows.length === 0)
      return res.status(404).json({ message: 'Audio file not found' });

    const audio = rows[0];

    // If already transcribed, return cached result
    if (audio.transcription_text) {
      return res.json({ transcription: audio.transcription_text, status: 'completed' });
    }

    // Call Python Transcription Service
    const pythonApiUrl = process.env.PYTHON_API_URL || 'http://localhost:8000/api/v1';
    
    const response = await fetch(`${pythonApiUrl}/audio/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace_id: String(audio.workspace_id),
        audio_urls: [audio.audio_url],
        request_id: `audio_${audioId}`
      })
    });

    if (!response.ok) {
      throw new Error(`Python API failed: ${response.statusText}`);
    }

    const { job_id } = await response.json();

    // Mark as processing and store python_job_id
    await pool.query(
      'UPDATE project_audio SET status = ?, python_job_id = ? WHERE id = ?',
      ['processing', job_id, audioId]
    );

    res.json({ message: 'Transcription started', status: 'processing', jobId: job_id });
  } catch (err) {
    console.error('Transcription initiation error:', err);
    res.status(500).json({ message: 'Failed to start transcription', error: err.message });
  }
};

// ── Get transcription status (with Python API polling) ──────────
const getTranscription = async (req, res) => {
  try {
    const { id, audioId } = req.params;
    const [rows] = await pool.query(
      'SELECT transcription_text, status, python_job_id FROM project_audio WHERE id = ? AND project_id = ? AND user_id = ?',
      [audioId, id, req.user.id]
    );
    if (rows.length === 0)
      return res.status(404).json({ message: 'Audio not found' });

    let { transcription_text, status, python_job_id } = rows[0];

    // If locally processing, poll Python service
    if (status === 'processing' && python_job_id) {
      try {
        const pythonApiUrl = process.env.PYTHON_API_URL || 'http://localhost:8000/api/v1';
        const response = await fetch(`${pythonApiUrl}/status/${python_job_id}`);
        
        if (response.ok) {
          const jobData = await response.json();
          
          if (jobData.status === 'completed' && jobData.result) {
            transcription_text = jobData.result.text;
            status = 'completed';
            
            // Sync with local DB
            await pool.query(
              'UPDATE project_audio SET transcription_text = ?, status = ? WHERE id = ?',
              [transcription_text, status, audioId]
            );
          } else if (jobData.status === 'failed' || jobData.status === 'error') {
            status = 'failed';
            await pool.query('UPDATE project_audio SET status = ? WHERE id = ?', [status, audioId]);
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
  uploadScript, uploadAudioFile, updateScriptText,
  updateProjectStatus, deleteProject,
  transcribeAudio, getTranscription, getProjectAudio,
};
