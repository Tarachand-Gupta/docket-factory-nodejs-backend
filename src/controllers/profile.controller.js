const { prisma } = require('../config/db');
const cloudinary = require('../config/cloudinary');

const PROFILE_SELECT = {
  id: true, first_name: true, last_name: true, email: true, phone: true,
  company_name: true, credits: true, avatar_url: true,
  is_email_verified: true, created_at: true,
};

const getProfile = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: PROFILE_SELECT,
    });
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json(user);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const updateProfile = async (req, res) => {
  try {
    const { first_name, last_name, phone, company_name } = req.body;
    if (!first_name || !last_name)
      return res.status(400).json({ message: 'First name and last name are required' });
    if (first_name.length > 50 || last_name.length > 50)
      return res.status(400).json({ message: 'Name must be 50 characters or less' });
    if (phone && phone.length > 20)
      return res.status(400).json({ message: 'Phone must be 20 characters or less' });
    if (company_name && company_name.length > 150)
      return res.status(400).json({ message: 'Company name must be 150 characters or less' });

    await prisma.user.update({
      where: { id: req.user.id },
      data: { first_name, last_name, phone: phone || null, company_name: company_name || null },
    });
    res.json({ message: 'Profile updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const uploadAvatar = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No image file provided' });

    const result = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'docket-factory/avatars',
          transformation: [{ width: 200, height: 200, crop: 'fill', gravity: 'face' }],
          allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
        },
        (error, result) => error ? reject(error) : resolve(result),
      );
      stream.end(req.file.buffer);
    });

    await prisma.user.update({
      where: { id: req.user.id },
      data: { avatar_url: result.secure_url },
    });

    res.json({ message: 'Avatar updated', avatar_url: result.secure_url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Failed to upload avatar' });
  }
};

module.exports = { getProfile, updateProfile, uploadAvatar };
