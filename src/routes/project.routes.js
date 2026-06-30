const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { uploadPDF, uploadAudio, handleUploadError } = require('../middleware/upload');
const {
  getProjects,
  createProject,
  getProject,
  uploadScript,
  uploadAudioFile,
  updateScriptText,
  updateProjectStatus,
  deleteProject,
  transcribeAudio,
  getTranscription,
  getProjectAudio,
  getProjectDocuments,
  deleteProjectDocument,
  getDocumentExtraction,
} = require('../controllers/project.controller');
const { getProjectScenes } = require('../controllers/scenes.controller');

router.get('/workspace/:workspaceId', protect, getProjects);
router.post('/workspace/:workspaceId', protect, createProject);
router.get('/:id', protect, getProject);
router.post('/:id/upload-pdf',   protect, uploadPDF.single('file'),   uploadScript,     handleUploadError);
router.post('/:id/upload-audio', protect, uploadAudio.single('file'), uploadAudioFile,  handleUploadError);
router.get('/:id/audio', protect, getProjectAudio);
router.get('/:id/documents', protect, getProjectDocuments);
// Real RAG output: retrieve + re-rank the reference bank for this project's script.
router.get('/:id/scenes', protect, getProjectScenes);
router.get('/:id/documents/:docId/extraction', protect, getDocumentExtraction);
router.delete('/:id/documents/:docId', protect, deleteProjectDocument);

router.put('/:id/script', protect, updateScriptText);
router.put('/:id/status', protect, updateProjectStatus);
router.delete('/:id', protect, deleteProject);

// Transcription routes (per audio file)
router.post('/:id/audio/:audioId/transcribe', protect, transcribeAudio);
router.get('/:id/audio/:audioId/transcription', protect, getTranscription);

module.exports = router;
