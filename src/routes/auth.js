const express = require('express');
const { validateRegistration, validateLogin } = require('../validation');
const { hashPassword, verifyPassword, DUMMY_HASH } = require('../passwords');
const {
  newSession,
  hashToken,
  getSessionToken,
  setSessionCookie,
  clearSessionCookie,
} = require('../session');
const usersRepo = require('../usersRepo');
const sessionsRepo = require('../sessionsRepo');
const requireAuth = require('../middleware/requireAuth');

const router = express.Router();

const DUPLICATE_KEY_ERROR = 11000;

/**
 * Creates a fresh session in the database and sets the cookie.
 * A new random token is issued on every login or registration.
 */
async function startSession(req, res, userId) {
  const session = newSession();
  await sessionsRepo.createSession({
    tokenHash: session.tokenHash,
    userId,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
  });
  setSessionCookie(req, res, session.token);
}

// Express 5 forwards rejected promises from async handlers to the error
// middleware, so these handlers need no outer try/catch.
// Never log req.body in this file: it contains passwords.

router.post('/register', async (req, res) => {
  const { value, errors } = validateRegistration(req.body);
  if (errors.length > 0) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }

  const passwordHash = await hashPassword(value.password);

  let user;
  try {
    user = await usersRepo.createUser({ username: value.username, passwordHash });
  } catch (err) {
    // The unique index on username is the race-safe check: two simultaneous
    // registrations of the same name cannot both succeed.
    if (err && err.code === DUPLICATE_KEY_ERROR) {
      return res.status(409).json({ error: 'Username already taken' });
    }
    throw err;
  }

  await startSession(req, res, user._id);
  res.status(201).json({ username: user.username });
});

router.post('/login', async (req, res) => {
  const { value, errors } = validateLogin(req.body);
  if (errors.length > 0) {
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }

  const user = await usersRepo.findByUsername(value.username);

  // Always run one password verification, even for an unknown username, so the
  // response time does not reveal which usernames exist.
  const passwordOk = await verifyPassword(value.password, user ? user.passwordHash : DUMMY_HASH);

  if (!user || !passwordOk) {
    // Same status and message for "no such user" and "wrong password".
    return res.status(401).json({ error: 'Invalid username or password' });
  }

  await startSession(req, res, user._id);
  res.status(200).json({ username: user.username });
});

router.post('/logout', async (req, res) => {
  const token = getSessionToken(req);
  if (token) {
    // Deleting the session document is what makes a copied cookie stop working.
    await sessionsRepo.deleteByTokenHash(hashToken(token));
  }
  clearSessionCookie(req, res);
  res.status(204).end(); // 204 also when there was no session
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await usersRepo.findById(req.user.id);
  // The session exists but its user is gone (account deleted in Atlas): treat as logged out.
  if (!user) return res.status(401).json({ error: 'Authentication required' });

  res.status(200).json({ username: user.username });
});

module.exports = router;
