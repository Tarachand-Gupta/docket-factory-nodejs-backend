// Total number of questions the user will step through per project.
// Override at deploy time with QUESTIONS_TOTAL=3 (etc.) for testing.
const TOTAL_QUESTIONS = parseInt(process.env.QUESTIONS_TOTAL || '14', 10);

// Default number of thumbnail candidates served per generated question.
const THUMBS_PER_QUESTION = parseInt(process.env.THUMBS_PER_QUESTION || '8', 10);

// Placeholder thumbnail asset path served by the frontend. The real RAG-backed
// service will return Cloudinary / Qdrant payload URLs in the same shape.
const DUMMY_THUMBNAIL_URL = '/assets/project/AI-Image.jpg';

// Stand-in question pool — cycled until the real LLM generator is wired up.
// Each entry mirrors the shape the AI service will return: question + subtitle.
const DUMMY_QUESTION_POOL = [
  { question: 'What lighting tone fits this scene?',           subtitle: 'Lighting influences the visual mood and depth of your scene' },
  { question: 'What mood should the video convey?',            subtitle: 'The emotional tone shapes how your audience connects with the content' },
  { question: 'What should the video pacing feel like?',       subtitle: 'Pacing controls the rhythm and energy of your final video' },
  { question: 'What color grading style do you prefer?',       subtitle: 'Color grading sets the overall visual aesthetic of your video' },
  { question: 'What camera angle works best here?',            subtitle: 'Angles drive perspective and audience engagement' },
  { question: 'What background music genre suits this scene?', subtitle: 'Music carries the emotional undertone of the scene' },
  { question: 'What location feel are you aiming for?',        subtitle: 'Locations anchor the world of your story' },
  { question: 'What time of day fits this scene?',             subtitle: 'Time of day affects lighting and mood' },
  { question: 'What weather mood should the scene have?',      subtitle: 'Weather conditions reinforce the emotional tone' },
  { question: 'What costume style fits your characters?',      subtitle: 'Costumes communicate character and period' },
  { question: 'What kind of facial expressions should the lead show?', subtitle: 'Expressions carry the emotional beats of the scene' },
  { question: 'What kind of editing style do you prefer?',     subtitle: 'Editing rhythm controls how the story unfolds' },
  { question: 'What aspect ratio is right for this project?',  subtitle: 'Aspect ratio sets the visual language and platform fit' },
  { question: 'What ending style feels right?',                subtitle: 'How a scene closes shapes what your audience remembers' },
];

module.exports = {
  TOTAL_QUESTIONS,
  THUMBS_PER_QUESTION,
  DUMMY_THUMBNAIL_URL,
  DUMMY_QUESTION_POOL,
};
