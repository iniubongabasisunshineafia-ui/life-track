const router = require('express').Router();
const { z } = require('zod');
const prisma = require('../db');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');

const text = (max) => z.string().trim().max(max).nullable().optional();
const schema = z.object({
  fullName: z.string().trim().min(2, 'Enter your name').max(100),
  dob: z.string().refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v) < new Date(), 'Enter a valid date of birth').nullable().optional(),
  sex: text(20),
  heightCm: z.number().min(30, 'Height looks too small').max(260, 'Height looks too large').nullable().optional(),
  weightKg: z.number().min(2).max(500).nullable().optional(),
  bloodGroup: text(5),
  allergies: text(500),
  conditions: text(500),
  medications: text(500),
});

router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    res.json({ profile: await prisma.profile.findUnique({ where: { userId: req.user.id } }) });
  } catch (err) { next(err); }
});

// full replace of the editable fields (blank = null)
router.put('/', validate(schema), async (req, res, next) => {
  try {
    const d = req.body;
    const orNull = (v) => (v === '' || v === undefined ? null : v);
    const profile = await prisma.profile.update({
      where: { userId: req.user.id },
      data: {
        fullName: d.fullName, dob: d.dob ? new Date(d.dob) : null, sex: orNull(d.sex),
        heightCm: orNull(d.heightCm), weightKg: orNull(d.weightKg), bloodGroup: orNull(d.bloodGroup),
        allergies: orNull(d.allergies), conditions: orNull(d.conditions), medications: orNull(d.medications),
      },
    });
    res.json({ profile });
  } catch (err) { next(err); }
});

module.exports = router;
