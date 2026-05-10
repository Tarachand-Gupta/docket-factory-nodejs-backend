const { prisma } = require('../config/db');

const getOnboarding = async (req, res) => {
  try {
    const row = await prisma.onboarding.findUnique({ where: { user_id: req.user.id } });
    res.json(row || null);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const saveOnboarding = async (req, res) => {
  try {
    const { project_type, scenes_elements, ai_assistance, completed } = req.body;
    await prisma.onboarding.upsert({
      where: { user_id: req.user.id },
      update: { project_type, scenes_elements, ai_assistance, completed: !!completed },
      create: {
        user_id: req.user.id,
        project_type, scenes_elements, ai_assistance,
        completed: !!completed,
      },
    });
    res.json({ message: 'Onboarding saved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { getOnboarding, saveOnboarding };
