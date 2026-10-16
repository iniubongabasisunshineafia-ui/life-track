const prisma = require('../db');

// Fire-and-forget: a failed audit write should never break the user's request.
async function logEvent(userId, event, meta) {
  try {
    await prisma.auditLog.create({
      data: { userId, event, meta: meta ? JSON.stringify(meta) : null },
    });
  } catch (err) {
    console.error('audit log failed:', err.message);
  }
}

module.exports = { logEvent };
