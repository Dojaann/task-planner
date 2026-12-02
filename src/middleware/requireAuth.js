const { getSessionToken, hashToken } = require('../session');
const sessionsRepo = require('../sessionsRepo');

function unauthorized(res) {
  return res.status(401).json({ error: 'Authentication required' });
}

/**
 * Lets a request through only if it carries a valid, unexpired session cookie.
 * On success it sets req.user = { id } (the owner's ObjectId) for the routes
 * that follow. Express 5 forwards a rejected promise from an async middleware
 * to the error handler, so no try/catch is needed here.
 */
async function requireAuth(req, res, next) {
  const token = getSessionToken(req);
  if (!token) return unauthorized(res);

  // The database only ever sees the hash of the token, never the token itself.
  const session = await sessionsRepo.findValidSession(hashToken(token));
  if (!session) return unauthorized(res);

  req.user = { id: session.userId };
  next();
}

module.exports = requireAuth;
