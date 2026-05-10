const { prisma } = require('../config/db');

const getWorkspaces = async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 12);
    const offset = (page - 1) * limit;

    const total = await prisma.workspace.count({ where: { user_id: req.user.id } });

    const workspaces = await prisma.workspace.findMany({
      where: { user_id: req.user.id },
      orderBy: { created_at: 'desc' },
      take: limit, skip: offset,
      include: { _count: { select: { projects: true } } },
    });

    // Preserve original `project_count` field shape from MySQL JOIN.
    const data = workspaces.map(({ _count, ...w }) => ({
      ...w,
      project_count: _count.projects,
    }));

    res.json({
      data,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const createWorkspace = async (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name) return res.status(400).json({ message: 'Workspace name is required' });
    if (name.length > 150) return res.status(400).json({ message: 'Workspace name must be 150 characters or less' });
    if (description && description.length > 500) return res.status(400).json({ message: 'Description must be 500 characters or less' });

    const ws = await prisma.workspace.create({
      data: { user_id: req.user.id, name, description: description || null },
    });
    res.status(201).json(ws);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const deleteWorkspace = async (req, res) => {
  try {
    const ws = await prisma.workspace.findFirst({
      where: { id: Number(req.params.id), user_id: req.user.id },
      select: { id: true },
    });
    if (!ws)
      return res.status(404).json({ message: 'Workspace not found' });

    await prisma.workspace.delete({ where: { id: ws.id } });
    res.json({ message: 'Workspace deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { getWorkspaces, createWorkspace, deleteWorkspace };
