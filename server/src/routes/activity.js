const router = require('express').Router();
const prisma = require('../db');
const { requireAuth } = require('../middleware/auth');

router.use(requireAuth);

const parse = (m) => { try { return m ? JSON.parse(m) : null; } catch { return null; } };

// The signed-in user's own audit trail: logins, exports, reports and SOS alerts.
router.get('/', async (req, res, next) => {
  try {
    const rows = await prisma.auditLog.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' }, take: 50 });
    res.json({ activity: rows.map((r) => ({ id: r.id, event: r.event, meta: parse(r.meta), createdAt: r.createdAt })) });
  } catch (err) { next(err); }
});

module.exports = router;
