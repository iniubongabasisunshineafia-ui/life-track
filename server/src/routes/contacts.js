const router = require('express').Router();
const { z } = require('zod');
const prisma = require('../db');
const AppError = require('../utils/AppError');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');

const MAX_CONTACTS = 5;
const blank = z.literal('');
const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(80),
  relationship: z.string().trim().max(40).optional().or(blank),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number'),
  email: z.string().trim().toLowerCase().email('Enter a valid email').optional().or(blank),
  priority: z.number().int().min(1).max(5).default(1),
});
const clean = (d) => ({ ...d, relationship: d.relationship || null, email: d.email || null });

async function owned(req) {
  const id = Number(req.params.id);
  const c = Number.isInteger(id) ? await prisma.contact.findFirst({ where: { id, userId: req.user.id } }) : null;
  if (!c) throw new AppError(404, 'NOT_FOUND', 'Contact not found');
  return c;
}

router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const contacts = await prisma.contact.findMany({ where: { userId: req.user.id }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] });
    res.json({ contacts, max: MAX_CONTACTS });
  } catch (err) { next(err); }
});

router.post('/', validate(schema), async (req, res, next) => {
  try {
    if ((await prisma.contact.count({ where: { userId: req.user.id } })) >= MAX_CONTACTS) {
      throw new AppError(409, 'LIMIT_REACHED', `You can save up to ${MAX_CONTACTS} emergency contacts`);
    }
    const contact = await prisma.contact.create({ data: { userId: req.user.id, ...clean(req.body) } });
    res.status(201).json({ contact });
  } catch (err) { next(err); }
});

router.put('/:id', validate(schema), async (req, res, next) => {
  try {
    const c = await owned(req);
    const contact = await prisma.contact.update({ where: { id: c.id }, data: clean(req.body) });
    res.json({ contact });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const c = await owned(req);
    await prisma.contact.delete({ where: { id: c.id } });
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
