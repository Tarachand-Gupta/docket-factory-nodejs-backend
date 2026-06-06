const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const {
  getPersonalityQuestions,
  submitPersonality,
  getPersonalityStatus,
} = require('../controllers/personality.controller');

// Director Profiling questionnaire (Profiling-System §3.1).
router.get('/questions', protect, getPersonalityQuestions);
router.post('/', protect, submitPersonality);
router.get('/status/:jobId', protect, getPersonalityStatus);

module.exports = router;
