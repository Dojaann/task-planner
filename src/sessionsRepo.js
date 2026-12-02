const { getSessionsCollection } = require('./db');

/** Stores a session. expiresAt must be a Date (not a string) so the TTL index can delete it. */
async function createSession({ tokenHash, userId, createdAt, expiresAt }) {
  await getSessionsCollection().insertOne({ tokenHash, userId, createdAt, expiresAt });
}

/**
 * Finds a session that has not expired. Expiry is checked in the query itself
 * because the TTL index only deletes expired sessions about once a minute.
 */
async function findValidSession(tokenHash, now = new Date()) {
  return getSessionsCollection().findOne({ tokenHash, expiresAt: { $gt: now } });
}

/** Deletes one session, so a copied cookie stops working. Safe if it does not exist. */
async function deleteByTokenHash(tokenHash) {
  await getSessionsCollection().deleteOne({ tokenHash });
}

module.exports = { createSession, findValidSession, deleteByTokenHash };
