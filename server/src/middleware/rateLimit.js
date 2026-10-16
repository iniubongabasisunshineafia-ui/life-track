const rateLimit = require('express-rate-limit');
const config = require('../config');

function make(windowMs, max, message, extra = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.env === 'test',
    ...extra,
    handler: (req, res) =>
      res.status(429).json({ error: { code: 'RATE_LIMITED', message } }),
  });
}

// register/demo: 30 per 15 min per IP
const authLimiter = make(15 * 60 * 1000, 30, 'Too many attempts, try again in a few minutes');
// login: only FAILED attempts count, so a real user is never locked out by their own successful logins
const loginLimiter = make(15 * 60 * 1000, 10, 'Too many failed logins, try again in a few minutes', { skipSuccessfulRequests: true });
// blanket ceiling for the whole API
const apiLimiter = make(15 * 60 * 1000, 1000, 'Too many requests, slow down a little');

module.exports = { authLimiter, loginLimiter, apiLimiter, make };
