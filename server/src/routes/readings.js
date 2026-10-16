const router = require('express').Router();
const { z } = require('zod');
const prisma = require('../db');
const AppError = require('../utils/AppError');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { LIMITS, classify } = require('../services/classifier');
const { logEvent } = require('../services/audit');

const TYPES = Object.keys(LIMITS);
const STATUSES = ['NORMAL', 'ELEVATED', 'CRITICAL'];
const r1 = (n) => Math.round(n * 10) / 10;
const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;

// shared by create and edit so both enforce the same limits
function rangeIssues(type, value, value2) {
  const L = LIMITS[type], out = [];
  if (value < L.min || value > L.max) out.push({ field: 'value', message: `Must be between ${L.min} and ${L.max} ${L.unit}` });
  if (type === 'BLOOD_PRESSURE') {
    if (value2 == null) out.push({ field: 'value2', message: 'Enter the diastolic (lower) number' });
    else if (value2 < L.min2 || value2 > L.max2) out.push({ field: 'value2', message: `Must be between ${L.min2} and ${L.max2}` });
    else if (value <= value2) out.push({ field: 'value2', message: 'Diastolic must be lower than systolic' });
  }
  return out;
}

const createSchema = z
  .object({
    metricType: z.enum(TYPES),
    value: z.number(),
    value2: z.number().optional(),
    source: z.enum(['MANUAL', 'SIMULATED']).default('MANUAL'),
    note: z.string().trim().max(300).optional(),
    recordedAt: z.string().datetime().optional(),
  })
  .superRefine((d, ctx) => {
    for (const i of rangeIssues(d.metricType, d.value, d.value2)) ctx.addIssue({ code: 'custom', path: [i.field], message: i.message });
    if (d.recordedAt && new Date(d.recordedAt) > new Date(Date.now() + 5 * 60 * 1000)) {
      ctx.addIssue({ code: 'custom', path: ['recordedAt'], message: 'Time cannot be in the future' });
    }
  });

const patchSchema = z.object({
  value: z.number(),
  value2: z.number().nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
});

function parseDay(s, endOfDay) {
  if (!s) return undefined;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new AppError(422, 'VALIDATION_ERROR', 'Dates must look like 2026-10-15');
  if (endOfDay) d.setUTCHours(23, 59, 59, 999);
  return d;
}

function buildWhere(req, deleted = false) {
  const q = req.query;
  const where = { userId: req.user.id, deletedAt: deleted ? { not: null } : null };
  if (q.metric) {
    if (!TYPES.includes(q.metric)) throw new AppError(422, 'VALIDATION_ERROR', 'Unknown metric');
    where.metricType = q.metric;
  }
  if (q.status) {
    if (!STATUSES.includes(q.status)) throw new AppError(422, 'VALIDATION_ERROR', 'Unknown status');
    where.status = q.status;
  }
  const from = parseDay(q.from), to = parseDay(q.to, true);
  if (from || to) where.recordedAt = { ...(from && { gte: from }), ...(to && { lte: to }) };
  return where;
}

async function findOwned(req, deleted) {
  const id = Number(req.params.id);
  const reading = Number.isInteger(id)
    ? await prisma.reading.findFirst({ where: { id, userId: req.user.id, deletedAt: deleted ? { not: null } : null } })
    : null;
  if (!reading) throw new AppError(404, 'NOT_FOUND', 'Reading not found');
  return reading;
}

router.use(requireAuth);

router.post('/', validate(createSchema), async (req, res, next) => {
  try {
    const d = req.body;
    const reading = await prisma.reading.create({
      data: {
        userId: req.user.id,
        metricType: d.metricType,
        value: d.value,
        value2: d.metricType === 'BLOOD_PRESSURE' ? d.value2 : null,
        unit: LIMITS[d.metricType].unit,
        status: classify(d.metricType, d.value, d.value2),
        source: d.source,
        note: d.note || null,
        recordedAt: d.recordedAt ? new Date(d.recordedAt) : new Date(),
      },
    });
    res.status(201).json({ reading });
  } catch (err) { next(err); }
});

// filtered, paginated log. ?deleted=1 shows the trash
router.get('/', async (req, res, next) => {
  try {
    const where = buildWhere(req, req.query.deleted === '1');
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const [total, readings] = await Promise.all([
      prisma.reading.count({ where }),
      prisma.reading.findMany({ where, orderBy: { recordedAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    res.json({ readings, total, page, pageSize });
  } catch (err) { next(err); }
});

router.get('/latest', async (req, res, next) => {
  try {
    const rows = await Promise.all(
      TYPES.map((t) => prisma.reading.findFirst({ where: { userId: req.user.id, metricType: t, deletedAt: null }, orderBy: { recordedAt: 'desc' } }))
    );
    res.json({ latest: Object.fromEntries(TYPES.map((t, i) => [t, rows[i]])) });
  } catch (err) { next(err); }
});

// chart data. range=day|week|month, or from+to for a custom range.
// Short spans return raw points, longer ones are averaged per day (tz = browser getTimezoneOffset()).
router.get('/stats', async (req, res, next) => {
  try {
    const { metric, range = 'week' } = req.query;
    if (!TYPES.includes(metric)) throw new AppError(422, 'VALIDATION_ERROR', 'Pick a metric');
    let from = parseDay(req.query.from), to = parseDay(req.query.to, true);
    if (from || to) {
      if (!(from && to) || from > to) throw new AppError(422, 'VALIDATION_ERROR', 'Pick a start and an end date, start first');
    } else {
      const spans = { day: 1, week: 7, month: 30 };
      if (!spans[range]) throw new AppError(422, 'VALIDATION_ERROR', 'Range must be day, week or month');
      to = new Date();
      from = new Date(to.getTime() - spans[range] * 864e5);
    }
    const rows = await prisma.reading.findMany({
      where: { userId: req.user.id, metricType: metric, deletedAt: null, recordedAt: { gte: from, lte: to } },
      orderBy: { recordedAt: 'asc' },
    });
    const isBP = metric === 'BLOOD_PRESSURE';
    const mode = to - from <= 2 * 864e5 ? 'raw' : 'daily';
    const off = (parseInt(req.query.tz, 10) || 0) * 60000;

    let points;
    if (mode === 'raw') {
      points = rows.map((r) => ({ t: r.recordedAt, v: r.value, v2: r.value2, status: r.status }));
    } else {
      const days = new Map();
      for (const r of rows) {
        const k = new Date(r.recordedAt.getTime() - off).toISOString().slice(0, 10);
        if (!days.has(k)) days.set(k, []);
        days.get(k).push(r);
      }
      points = [...days.entries()].map(([date, rs]) => {
        const v = rs.map((x) => x.value), v2 = rs.map((x) => x.value2).filter((x) => x != null);
        return { date, n: rs.length, avg: r1(avg(v)), min: Math.min(...v), max: Math.max(...v), ...(isBP && v2.length && { avg2: r1(avg(v2)) }) };
      });
    }

    let kpis = { count: 0 };
    if (rows.length) {
      const v = rows.map((x) => x.value), n = v.length, third = Math.max(1, Math.floor(n / 3));
      const diff = (avg(v.slice(-third)) - avg(v.slice(0, third))) / avg(v.slice(0, third));
      const last = rows[n - 1];
      kpis = {
        count: n,
        avg: r1(avg(v)),
        ...(isBP && { avg2: r1(avg(rows.map((x) => x.value2))) }),
        min: Math.min(...v),
        max: Math.max(...v),
        flagged: rows.filter((x) => x.status !== 'NORMAL').length,
        latest: { value: last.value, value2: last.value2, status: last.status, recordedAt: last.recordedAt },
        trend: n < 3 ? 'flat' : diff > 0.02 ? 'up' : diff < -0.02 ? 'down' : 'flat',
      };
    }
    res.json({ metric, mode, from, to, points, kpis });
  } catch (err) { next(err); }
});

const csvCell = (v) => {
  if (v == null) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

router.get('/export', async (req, res, next) => {
  try {
    const format = req.query.format || 'csv';
    if (!['csv', 'json'].includes(format)) throw new AppError(422, 'VALIDATION_ERROR', 'Format must be csv or json');
    const rows = await prisma.reading.findMany({ where: buildWhere(req), orderBy: { recordedAt: 'desc' } });
    const clean = rows.map((r) => ({
      recordedAt: r.recordedAt.toISOString(), metric: r.metricType, value: r.value, value2: r.value2,
      unit: r.unit, status: r.status, source: r.source, note: r.note,
    }));
    logEvent(req.user.id, 'EXPORT', { format, count: clean.length });
    res.setHeader('Content-Disposition', `attachment; filename="life-track-readings.${format}"`);
    if (format === 'json') return res.json({ exportedAt: new Date().toISOString(), count: clean.length, readings: clean });
    const cols = ['recordedAt', 'metric', 'value', 'value2', 'unit', 'status', 'source', 'note'];
    res.type('text/csv').send([cols.join(','), ...clean.map((c) => cols.map((k) => csvCell(c[k])).join(','))].join('\n'));
  } catch (err) { next(err); }
});

router.patch('/:id', validate(patchSchema), async (req, res, next) => {
  try {
    const old = await findOwned(req, false);
    const isBP = old.metricType === 'BLOOD_PRESSURE';
    const value = req.body.value;
    const value2 = isBP ? (req.body.value2 ?? old.value2) : null;
    const issues = rangeIssues(old.metricType, value, value2);
    if (issues.length) throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid', issues);

    const [reading] = await prisma.$transaction([
      prisma.reading.update({
        where: { id: old.id },
        data: { value, value2, status: classify(old.metricType, value, value2), ...(req.body.note !== undefined && { note: req.body.note || null }) },
      }),
      prisma.readingAudit.create({
        data: { readingId: old.id, action: 'EDIT', oldValue: old.value, oldValue2: old.value2, newValue: value, newValue2: value2 },
      }),
    ]);
    res.json({ reading });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const old = await findOwned(req, false);
    await prisma.$transaction([
      prisma.reading.update({ where: { id: old.id }, data: { deletedAt: new Date() } }),
      prisma.readingAudit.create({ data: { readingId: old.id, action: 'DELETE', oldValue: old.value, oldValue2: old.value2 } }),
    ]);
    res.status(204).end();
  } catch (err) { next(err); }
});

router.post('/:id/restore', async (req, res, next) => {
  try {
    const old = await findOwned(req, true);
    const [reading] = await prisma.$transaction([
      prisma.reading.update({ where: { id: old.id }, data: { deletedAt: null } }),
      prisma.readingAudit.create({ data: { readingId: old.id, action: 'RESTORE', newValue: old.value, newValue2: old.value2 } }),
    ]);
    res.json({ reading });
  } catch (err) { next(err); }
});

module.exports = router;
