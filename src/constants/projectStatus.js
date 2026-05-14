// Single source of truth for project lifecycle status values.
//
// draft           — created, no script submitted yet
// processing      — script submitted, AI prep about to start (transient)
// questions_ready — prep done, ready for user to step through Q&A
// in_progress    — user is partway through the Q&A loop
// completed      — all questions answered, project finalised
// failed         — prep or generation failed irrecoverably
const VALID_PROJECT_STATUSES = [
  'draft',
  'processing',
  'questions_ready',
  'in_progress',
  'completed',
  'failed',
];

module.exports = { VALID_PROJECT_STATUSES };
