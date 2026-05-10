const { prisma } = require('../config/db');

const getWishlist = async (req, res) => {
  try {
    const { search, sort } = req.query;
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 12);
    const offset = (page - 1) * limit;

    const where = {
      user_id: req.user.id,
      ...(search ? { project: { name: { contains: search, mode: 'insensitive' } } } : {}),
    };

    const total = await prisma.wishlist.count({ where });

    const rows = await prisma.wishlist.findMany({
      where,
      include: { project: { select: { name: true } } },
      orderBy: { created_at: sort === 'oldest' ? 'asc' : 'desc' },
      take: limit, skip: offset,
    });

    // Preserve original `project_name` JOIN field on each row.
    const data = rows.map(({ project, ...w }) => ({ ...w, project_name: project?.name ?? null }));

    res.json({
      data,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const addToWishlist = async (req, res) => {
  try {
    const { project_id, image_url, image_index, question_id, tags } = req.body;
    if (!project_id) return res.status(400).json({ message: 'project_id is required' });

    const item = await prisma.wishlist.create({
      data: {
        user_id: req.user.id,
        project_id: Number(project_id),
        image_url: image_url || null,
        image_index: image_index || 0,
        question_id: question_id || null,
        tags: tags || null,
      },
    });
    res.status(201).json(item);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const removeFromWishlist = async (req, res) => {
  try {
    await prisma.wishlist.deleteMany({
      where: { id: Number(req.params.id), user_id: req.user.id },
    });
    res.json({ message: 'Removed from wishlist' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const useWishlistItem = async (req, res) => {
  try {
    const { target_project_id } = req.body;
    if (!target_project_id) return res.status(400).json({ message: 'target_project_id is required' });

    const item = await prisma.wishlist.findFirst({
      where: { id: Number(req.params.id), user_id: req.user.id },
    });
    if (!item) return res.status(404).json({ message: 'Wishlist item not found' });

    const project = await prisma.project.findFirst({
      where: { id: Number(target_project_id), user_id: req.user.id },
    });
    if (!project) return res.status(404).json({ message: 'Project not found' });

    res.json({
      message: `Video added successfully in ${project.name}`,
      project_name: project.name,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { getWishlist, addToWishlist, removeFromWishlist, useWishlistItem };
