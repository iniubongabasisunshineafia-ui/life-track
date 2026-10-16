const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const prisma = require('../db');
const config = require('../config');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { make } = require('../middleware/rateLimit');
const AppError = require('../utils/AppError');
const { logEvent } = require('../services/audit');
const { issueToken, cookieOptions } = require('../controllers/authController');

// Only WRONG passwords count, so a thief with a stolen session can't guess the password here.
const passwordLimiter = make(15 * 60 * 1000, 8, 'Too many wrong passwords. Try again in a few minutes.', { skipSuccessfulRequests: true });

const passwordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(72, 'New password is too long'),
});

const deleteSchema = z.object({
  password: z.string().max(72).optional(),
  confirm: z.string().optional(),
});

router.use(requireAuth);

const parse = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
const stripUser = ({ userId, ...rest }) => rest; // eslint-disable-line no-unused-vars

// Everything we hold about this person, as one file. Never includes the password hash.
router.get('/export', async (req, res, next) => {
  try {
    const where = { userId: req.user.id };
    const [profile, readings, contacts, alerts, reports, activity] = await Promise.all([
      prisma.profile.findUnique({ where }),
      prisma.reading.findMany({ where, orderBy: { recordedAt: 'asc' } }),
      prisma.contact.findMany({ where, orderBy: { priority: 'asc' } }),
      prisma.alert.findMany({ where, orderBy: { createdAt: 'asc' } }),
      prisma.report.findMany({ where, orderBy: { createdAt: 'asc' } }),
      prisma.auditLog.findMany({ where, orderBy: { createdAt: 'asc' } }),
    ]);

    const data = {
      exportedAt: new Date().toISOString(),
      note: 'This is a copy of the data Life Track holds about you. It is not a medical record.',
      account: { email: req.user.email, createdAt: req.user.createdAt },
      profile: profile && stripUser(profile),
      readings: readings.map(stripUser),
      contacts: contacts.map(stripUser),
      alerts: alerts.map((a) => ({ ...stripUser(a), vitals: parse(a.vitals) })),
      reports: reports.map((r) => ({ ...stripUser(r), metrics: r.metrics.split(','), summary: parse(r.summary) })),
      activity: activity.map((a) => ({ event: a.event, meta: parse(a.meta), createdAt: a.createdAt })),
    };

    logEvent(req.user.id, 'DATA_EXPORT');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="life-track-my-data-${new Date().toISOString().slice(0, 10)}.json"`);
    res.send(JSON.stringify(data, null, 2));
  } catch (err) { next(err); }
});

// A wrong password here is 403, not 401: the app treats 401 as "your session ended" and logs you out.
router.post('/password', passwordLimiter, validate(passwordSchema), async (req, res, next) => {
  try {
    if (req.user.isDemo) throw new AppError(403, 'DEMO_ACCOUNT', 'Demo accounts have no password to change');
    const { currentPassword, newPassword } = req.body;
    if (!(await bcrypt.compare(currentPassword, req.user.passwordHash))) {
      throw new AppError(403, 'WRONG_PASSWORD', 'Your current password is not correct');
    }
    if (newPassword === currentPassword) {
      throw new AppError(400, 'SAME_PASSWORD', 'Choose a password that is different from your current one');
    }
    const passwordHash = await bcrypt.hash(newPassword, 10);
    const user = await prisma.user.update({ where: { id: req.user.id }, data: { passwordHash } });
    issueToken(res, user); // this device stays logged in; every other device is logged out
    logEvent(user.id, 'PASSWORD_CHANGE');
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST rather than DELETE: some proxies drop request bodies on DELETE.
router.post('/delete', passwordLimiter, validate(deleteSchema), async (req, res, next) => {
  try {
    if (req.body.confirm !== 'DELETE') {
      throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid', [{ field: 'confirm', message: 'Type DELETE in capital letters to confirm' }]);
    }
    if (!req.user.isDemo) {
      if (!req.body.password) throw new AppError(400, 'PASSWORD_REQUIRED', 'Enter your password to delete your account');
      if (!(await bcrypt.compare(req.body.password, req.user.passwordHash))) {
        throw new AppError(403, 'WRONG_PASSWORD', 'That password is not correct');
      }
    }
    const id = req.user.id;
    // The user row cascades to profile, readings (and their edit history), contacts, alerts and reports.
    // Activity logs are only unlinked by the database, so they are deleted explicitly: nothing is left behind.
    await prisma.$transaction([
      prisma.auditLog.deleteMany({ where: { userId: id } }),
      prisma.user.delete({ where: { id } }),
    ]);
    res.clearCookie(config.cookieName, cookieOptions(undefined));
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
