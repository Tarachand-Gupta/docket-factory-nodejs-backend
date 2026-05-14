const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { prisma } = require('../config/db');
const { sendOTPEmail } = require('../config/mailer');
require('dotenv').config();

const generateOTP = () => Math.floor(100000 + Math.random() * 900000).toString();

const generateToken = (user) =>
  jwt.sign({ id: user.id, email: user.email }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });

const register = async (req, res) => {
  try {
    const { first_name, last_name, email, phone, company_name, password } = req.body;

    if (!first_name || !last_name || !email || !password)
      return res.status(400).json({ message: 'First name, last name, email and password are required' });
    if (first_name.length > 50 || last_name.length > 50)
      return res.status(400).json({ message: 'Name must be 50 characters or less' });
    if (email.length > 150)
      return res.status(400).json({ message: 'Email must be 150 characters or less' });
    if (password.length < 8)
      return res.status(400).json({ message: 'Password must be at least 8 characters' });
    if (phone && phone.length > 20)
      return res.status(400).json({ message: 'Phone number must be 20 characters or less' });
    if (company_name && company_name.length > 150)
      return res.status(400).json({ message: 'Company name must be 150 characters or less' });

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing)
      return res.status(409).json({ message: 'Email already registered' });

    const hashed = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: {
        first_name, last_name, email,
        phone: phone || null,
        company_name: company_name || null,
        password: hashed,
      },
    });

    const otp = generateOTP();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.otp.create({
      data: { user_id: user.id, otp, type: 'email', expires_at: expiresAt },
    });

    try {
      await sendOTPEmail(email, otp);
    } catch {
      console.warn('Email sending failed (check .env credentials). DEV OTP:', otp);
    }

    res.status(201).json({ message: 'Registered successfully. Check your email for OTP.', userId: user.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ message: 'Email and password required' });

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user)
      return res.status(401).json({ message: 'Invalid credentials' });

    const match = await bcrypt.compare(password, user.password);
    if (!match)
      return res.status(401).json({ message: 'Invalid credentials' });

    if (!user.is_email_verified)
      return res.status(403).json({ message: 'Please verify your email first', userId: user.id });

    const token = generateToken(user);
    const { password: _, ...userData } = user;

    const ob = await prisma.onboarding.findUnique({ where: { user_id: user.id } });
    const onboardingDone = !!ob?.completed;

    res.json({ token, user: userData, onboardingDone });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const verifyEmailOTP = async (req, res) => {
  try {
    const { userId, otp } = req.body;
    if (!userId || !otp)
      return res.status(400).json({ message: 'userId and otp required' });

    const record = await prisma.otp.findFirst({
      where: {
        user_id: Number(userId),
        otp,
        type: 'email',
        used: false,
        expires_at: { gt: new Date() },
      },
      orderBy: { created_at: 'desc' },
    });

    if (!record)
      return res.status(400).json({ message: 'Invalid or expired OTP' });

    await prisma.otp.update({ where: { id: record.id }, data: { used: true } });
    const user = await prisma.user.update({
      where: { id: Number(userId) },
      data: { is_email_verified: true },
    });

    const token = generateToken(user);
    const { password: _, ...userData } = user;
    res.json({ message: 'Email verified successfully', token, user: userData, onboardingDone: false });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const resendOTP = async (req, res) => {
  try {
    const { userId } = req.body;
    const user = await prisma.user.findUnique({ where: { id: Number(userId) } });
    if (!user)
      return res.status(404).json({ message: 'User not found' });

    const otp = generateOTP();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.otp.create({
      data: { user_id: user.id, otp, type: 'email', expires_at: expiresAt },
    });

    try {
      await sendOTPEmail(user.email, otp);
    } catch {
      console.warn('Email sending failed. DEV OTP:', otp);
    }
    res.json({ message: 'OTP resent successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const getMe = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true, first_name: true, last_name: true, email: true, phone: true,
        company_name: true, credits: true, avatar_url: true,
        billing_info: true, gstin: true,
        is_email_verified: true, created_at: true,
      },
    });
    if (!user)
      return res.status(404).json({ message: 'User not found' });
    res.json(user);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ message: 'Email is required' });

    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    // Always return success to prevent email enumeration
    if (!user)
      return res.json({ message: 'If that email exists, an OTP has been sent.' });

    const otp = generateOTP();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.otp.create({
      data: { user_id: user.id, otp, type: 'email', expires_at: expiresAt },
    });

    try {
      await sendOTPEmail(email, otp);
    } catch {
      console.warn('Email sending failed. DEV Reset OTP:', otp);
    }

    res.json({ message: 'If that email exists, an OTP has been sent.', userId: user.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const resetPassword = async (req, res) => {
  try {
    const { userId, otp, newPassword } = req.body;
    if (!userId || !otp || !newPassword)
      return res.status(400).json({ message: 'userId, otp and newPassword are required' });
    if (newPassword.length < 8)
      return res.status(400).json({ message: 'Password must be at least 8 characters' });

    const record = await prisma.otp.findFirst({
      where: {
        user_id: Number(userId),
        otp,
        type: 'email',
        used: false,
        expires_at: { gt: new Date() },
      },
      orderBy: { created_at: 'desc' },
    });

    if (!record)
      return res.status(400).json({ message: 'Invalid or expired OTP' });

    await prisma.otp.update({ where: { id: record.id }, data: { used: true } });
    const hashed = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({ where: { id: Number(userId) }, data: { password: hashed } });

    res.json({ message: 'Password reset successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// Logout — client always clears localStorage; this endpoint exists so
// a future token blacklist (Redis) can be plugged in here without
// changing the frontend.
const logout = async (req, res) => {
  res.json({ message: 'Logged out successfully' });
};

module.exports = { register, login, verifyEmailOTP, resendOTP, getMe, forgotPassword, resetPassword, logout };
