const router = require('express').Router();
const { z } = require('zod');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { authLimiter, loginLimiter } = require('../middleware/rateLimit');
const ctrl = require('../controllers/authController');

const email = z.string().trim().toLowerCase().email('Enter a valid email');

const registerSchema = z.object({
  email,
  password: z.string().min(8, 'Password must be at least 8 characters').max(72),
  fullName: z.string().trim().min(2, 'Enter your name').max(100),
  dob: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v) < new Date(), 'Enter a valid date of birth')
    .optional(),
});

const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password'),
});

router.post('/register', authLimiter, validate(registerSchema), ctrl.register);
router.post('/login', loginLimiter, validate(loginSchema), ctrl.login);
router.post('/demo', authLimiter, ctrl.demo);
router.post('/logout', ctrl.logout);
router.get('/me', requireAuth, ctrl.me);

module.exports = router;
