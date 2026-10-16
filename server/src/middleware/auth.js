const jwt = require('jsonwebtoken');
const config = require('../config');
const prisma = require('../db');
const AppError = require('../utils/AppError');

async function requireAuth(req, res, next) {
  try {
    const token = req.cookies[config.cookieName];
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in');

    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      throw new AppError(401, 'INVALID_TOKEN', 'Session expired, please log in again');
    }

    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) throw new AppError(401, 'INVALID_TOKEN', 'Account no longer exists');

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) {
      return next(new AppError(403, 'FORBIDDEN', 'You do not have access to this'));
    }
    next();
  };
}

module.exports = { requireAuth, requireRole };
