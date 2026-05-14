const express = require('express');
const router = express.Router({ mergeParams: true });
const { protect } = require('../middleware/auth');
const {
  saveQuestion,
  getQuestions,
  prepQuestions,
  nextQuestion,
} = require('../controllers/questions.controller');

router.get('/', protect, getQuestions);
router.post('/', protect, saveQuestion);
router.post('/prep', protect, prepQuestions);
router.post('/next', protect, nextQuestion);

module.exports = router;
