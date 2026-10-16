const AppError = require('../utils/AppError');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Defence in depth on top of SameSite=Lax cookies: a browser always sends Origin on
// cross-site POST/PUT/PATCH/DELETE, so if it is present it must match our own host.
// Requests with no Origin header (curl, Supertest, server-to-server) are let through.
function sameOrigin(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  let host = null;
  try { host = new URL(origin).host; } catch { /* "null" or garbage: treated as foreign */ }
  if (host && host === req.get('host')) return next();
  next(new AppError(403, 'BAD_ORIGIN', 'Cross-site requests are not allowed'));
}

// Health data should never sit in a browser or proxy cache.
function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

module.exports = { sameOrigin, noStore };
