const { prisma } = require('../config/db');

const ownProject = (id, userId) =>
  prisma.project.findFirst({ where: { id: Number(id), user_id: userId }, select: { id: true } });

const getQuestions = async (req, res) => {
  try {
    const project = await ownProject(req.params.projectId, req.user.id);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    const rows = await prisma.projectQuestion.findMany({
      where: { project_id: project.id },
      orderBy: { question_order: 'asc' },
    });
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const saveQuestion = async (req, res) => {
  try {
    const { question, answer, question_order } = req.body;
    const project = await ownProject(req.params.projectId, req.user.id);
    if (!project) return res.status(404).json({ message: 'Project not found' });

    // Upsert by (project_id, question_order)
    const existing = await prisma.projectQuestion.findFirst({
      where: { project_id: project.id, question_order: Number(question_order) },
      select: { id: true },
    });

    if (existing) {
      await prisma.projectQuestion.update({
        where: { id: existing.id },
        data: { question, answer },
      });
    } else {
      await prisma.projectQuestion.create({
        data: {
          project_id: project.id,
          question, answer,
          question_order: Number(question_order),
        },
      });
    }

    res.json({ message: 'Question saved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { getQuestions, saveQuestion };
