const router = require('express').Router();
const { z } = require('zod');
const prisma = require('../db');
const AppError = require('../utils/AppError');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { make } = require('../middleware/rateLimit');
const { LIMITS } = require('../services/classifier');
const { logEvent } = require('../services/audit');

const COOLDOWN_MS = 5 * 60 * 1000;
const LABEL = { HEART_RATE: 'Heart rate', BLOOD_PRESSURE: 'Blood pressure', SPO2: 'Oxygen', TEMPERATURE: 'Temperature', WEIGHT: 'Weight' };
const sosLimiter = make(15 * 60 * 1000, 10, 'Too many alerts in a short time');

const sosSchema = z.object({
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

// the vitals column holds a JSON blob: { readings: [...], recipients: [...] }
const shape = (a) => {
  const extra = a.vitals ? JSON.parse(a.vitals) : {};
  return {
    id: a.id, message: a.message, status: a.status, createdAt: a.createdAt,
    latitude: a.latitude, longitude: a.longitude,
    readings: extra.readings || [], recipients: extra.recipients || [],
  };
};

router.use(requireAuth);

// Simulated: nothing is actually sent. The alert is stored and shown in the outbox.
router.post('/sos', sosLimiter, validate(sosSchema), async (req, res, next) => {
  try {
    const userId = req.user.id;
    const contacts = await prisma.contact.findMany({ where: { userId }, orderBy: [{ priority: 'asc' }] });
    if (!contacts.length) throw new AppError(409, 'NO_CONTACTS', 'Add at least one emergency contact first');

    const last = await prisma.alert.findFirst({ where: { userId, status: 'SENT_MOCK' }, orderBy: { createdAt: 'desc' } });
    if (last) {
      const wait = COOLDOWN_MS - (Date.now() - new Date(last.createdAt).getTime());
      if (wait > 0) {
        throw new AppError(429, 'COOLDOWN', `An alert was sent a moment ago. You can send another in ${Math.ceil(wait / 60000)} min.`, { retryAfterSeconds: Math.ceil(wait / 1000) });
      }
    }

    const rows = await Promise.all(Object.keys(LIMITS).map((t) =>
      prisma.reading.findFirst({ where: { userId, metricType: t, deletedAt: null }, orderBy: { recordedAt: 'desc' } })));
    const readings = rows.filter(Boolean).map((r) => ({
      metric: r.metricType, label: LABEL[r.metricType], value: r.value, value2: r.value2, unit: r.unit, status: r.status, recordedAt: r.recordedAt,
    }));
    const profile = await prisma.profile.findUnique({ where: { userId } });
    const name = profile?.fullName || req.user.email;
    const { latitude, longitude } = req.body;

    const vitalsText = readings.length
      ? readings.map((r) => `${r.label} ${r.value2 != null ? `${r.value}/${r.value2}` : r.value} ${r.unit} (${r.status.toLowerCase()})`).join('; ')
      : 'no readings recorded yet';
    const message = [
      `${name} may need help. This is an emergency alert from Life Track sent ${new Date().toUTCString()}.`,
      `Latest readings: ${vitalsText}.`,
      latitude != null && longitude != null ? `Last known location: https://maps.google.com/?q=${latitude},${longitude}` : 'Location was not shared.',
    ].join('\n');

    const alert = await prisma.alert.create({
      data: {
        userId, message, latitude: latitude ?? null, longitude: longitude ?? null, status: 'SENT_MOCK',
        vitals: JSON.stringify({ readings, recipients: contacts.map((c) => ({ name: c.name, relationship: c.relationship, phone: c.phone, email: c.email })) }),
      },
    });
    logEvent(userId, 'SOS', { recipients: contacts.length });
    res.status(201).json({ alert: shape(alert) });
  } catch (err) { next(err); }
});

router.get('/', async (req, res, next) => {
  try {
    const alerts = await prisma.alert.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' }, take: 20 });
    res.json({ alerts: alerts.map(shape) });
  } catch (err) { next(err); }
});

module.exports = router;
