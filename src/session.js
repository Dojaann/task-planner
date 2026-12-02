const crypto = require('crypto');

const COOKIE_NAME = 'sid';
const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000; // fixed 7 days, no sliding renewal

/** Random, unguessable token (256 bits), safe to put in a cookie. */
function createToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/** SHA-256 hex of a token. Only this hash is stored, so a database leak exposes no live sessions. */
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Everything needed to start a session: the raw token (for the cookie) and the values to store. */
function newSession(now = new Date()) {
  const token = createToken();
  return {
    token,
    tokenHash: hashToken(token),
    createdAt: now,
    expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS), // must be a real Date for the TTL index
  };
}

/** Parses a Cookie header into a { name: value } object. Replaces the cookie-parser package. */
function parseCookies(header) {
  const cookies = Object.create(null); // no prototype, so a cookie named "__proto__" is harmless
  if (typeof header !== 'string') return cookies;

  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;

    const name = part.slice(0, eq).trim();
    if (!name || name in cookies) continue; // first occurrence wins

    const raw = part.slice(eq + 1).trim();
    try {
      cookies[name] = decodeURIComponent(raw);
    } catch {
      cookies[name] = raw; // malformed %-sequence: keep the raw value, it will simply not match a session
    }
  }
  return cookies;
}

/** Returns the raw session token from the request's cookie, or null. */
function getSessionToken(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  return token || null;
}

// Same flags are used to set and clear the cookie. Browsers only remove a cookie
// when the clearing Set-Cookie matches the original's path.
// secure follows req.secure, which is true behind Render's HTTPS proxy
// (thanks to app.set('trust proxy', 1)) and false on http://localhost.
function cookieOptions(req) {
  return { httpOnly: true, sameSite: 'lax', path: '/', secure: req.secure };
}

function setSessionCookie(req, res, token) {
  res.cookie(COOKIE_NAME, token, { ...cookieOptions(req), maxAge: SESSION_LIFETIME_MS });
}

function clearSessionCookie(req, res) {
  res.clearCookie(COOKIE_NAME, cookieOptions(req));
}

module.exports = {
  COOKIE_NAME,
  SESSION_LIFETIME_MS,
  newSession,
  hashToken,
  parseCookies,
  getSessionToken,
  setSessionCookie,
  clearSessionCookie,
};
