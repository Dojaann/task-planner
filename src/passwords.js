const crypto = require('crypto');
const { promisify } = require('util');

// Async version: the hashing runs on libuv's thread pool, so the event loop
// keeps serving other requests while one password is being hashed.
const scrypt = promisify(crypto.scrypt);

const SALT_BYTES = 16;
const KEY_BYTES = 64;

/**
 * A well-formed hash that matches no real password. Login verifies against it
 * when the username does not exist, so "unknown user" costs the same time as
 * "wrong password" and response time does not reveal which usernames exist.
 */
const DUMMY_HASH = `scrypt:${'00'.repeat(SALT_BYTES)}:${'00'.repeat(KEY_BYTES)}`;

/** Returns "scrypt:<salt hex>:<hash hex>" using a fresh random salt. */
async function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const key = await scrypt(password, salt, KEY_BYTES);
  return `scrypt:${salt.toString('hex')}:${key.toString('hex')}`;
}

/** True only if `password` matches a hash produced by hashPassword(). Never throws on bad input. */
async function verifyPassword(password, storedHash) {
  const parts = typeof storedHash === 'string' ? storedHash.split(':') : [];
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;

  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  if (salt.length === 0 || expected.length === 0) return false;

  const actual = await scrypt(password, salt, expected.length);
  // Constant-time comparison; both buffers have the same length by construction.
  return crypto.timingSafeEqual(actual, expected);
}

module.exports = { hashPassword, verifyPassword, DUMMY_HASH };
