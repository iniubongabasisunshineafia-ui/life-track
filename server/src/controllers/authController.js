const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const prisma = require('../db');
const config = require('../config');
const AppError = require('../utils/AppError');
const { logEvent } = require('../services/audit');
const { seedReadings } = require('../services/demoData');
const pwVersion = require('../utils/pwVersion');

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.env === 'production',
    maxAge,
  };
}

function issueToken(res, user, maxAge = config.cookieMaxAgeMs) {
  const token = jwt.sign({ sub: user.id, role: user.role, pv: pwVersion(user.passwordHash) }, config.jwtSecret, {
    expiresIn: Math.floor(maxAge / 1000),
  });
  res.cookie(config.cookieName, token, cookieOptions(maxAge));
}

// shared with the account routes (password change re-issues the cookie; deletion clears it)
exports.issueToken = issueToken;
exports.cookieOptions = cookieOptions;

function publicUser(user, profile) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    isDemo: user.isDemo,
    profile: profile || null,
  };
}

exports.register = async (req, res, next) => {
  try {
    const { email, password, fullName, dob } = req.body;

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        profile: { create: { fullName, dob: dob ? new Date(dob) : null } },
      },
      include: { profile: true },
    });

    issueToken(res, user);
    logEvent(user.id, 'REGISTER');
    res.status(201).json({ user: publicUser(user, user.profile) });
  } catch (err) {
    next(err);
  }
};

exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const user = await prisma.user.findUnique({ where: { email }, include: { profile: true } });

    // compare even when the user doesn't exist so response time doesn't leak which emails are registered
    const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
    if (!user || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is wrong');

    issueToken(res, user);
    logEvent(user.id, 'LOGIN');
    res.json({ user: publicUser(user, user.profile) });
  } catch (err) {
    next(err);
  }
};

// Each demo visitor gets their own throwaway account with 30 days of sample data,
// so one person deleting stuff never breaks another person's demo.
exports.demo = async (req, res, next) => {
  try {
    const DAY = 24 * 60 * 60 * 1000;
    await prisma.user.deleteMany({
      where: { isDemo: true, createdAt: { lt: new Date(Date.now() - DAY) } },
    });

    const id = crypto.randomBytes(6).toString('hex');
    const user = await prisma.user.create({
      data: {
        email: `demo-${id}@demo.lifetrack.local`,
        passwordHash: await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 8),
        isDemo: true,
        profile: {
          create: {
            fullName: 'Demo User',
            dob: new Date('2002-05-14'),
            sex: 'Female',
            heightCm: 168,
            weightKg: 70,
            bloodGroup: 'O+',
          },
        },
        contacts: {
          create: [
            { name: 'Mum', relationship: 'Parent', phone: '+2348000000001', priority: 1 },
            { name: 'Dr. Demo', relationship: 'Doctor', phone: '+2348000000002', priority: 2 },
          ],
        },
      },
      include: { profile: true },
    });
    await seedReadings(user.id, 30);

    issueToken(res, user, DAY);
    res.status(201).json({ user: publicUser(user, user.profile) });
  } catch (err) {
    next(err);
  }
};

exports.logout = (req, res) => {
  res.clearCookie(config.cookieName, cookieOptions(undefined));
  res.status(204).end();
};

exports.me = async (req, res, next) => {
  try {
    const profile = await prisma.profile.findUnique({ where: { userId: req.user.id } });
    res.json({ user: publicUser(req.user, profile) });
  } catch (err) {
    next(err);
  }
};
