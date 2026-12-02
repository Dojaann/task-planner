const { MongoClient } = require('mongodb');

let db = null;

/**
 * Creates the indexes the app relies on. createIndex is idempotent: if an
 * identical index already exists, MongoDB does nothing, so this is safe to run
 * on every startup (locally and on every Render deploy).
 */
async function ensureIndexes(database) {
  await Promise.all([
    // One account per username. A duplicate insert fails with error code 11000.
    database.collection('users').createIndex({ username: 1 }, { unique: true }),

    // Fast session lookup by the hashed token.
    database.collection('sessions').createIndex({ tokenHash: 1 }, { unique: true }),

    // TTL index: MongoDB itself deletes a session once its expiresAt (a real Date)
    // has passed. No cron job or worker needed. The cleanup runs about once a
    // minute, so requireAuth still checks expiry itself.
    database.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),

    // Matches the main query: one user's tasks sorted by due date.
    database.collection('tasks').createIndex({ userId: 1, dueDate: 1 }),
  ]);
}

/**
 * Connects to MongoDB once, creates the indexes and caches the database handle.
 * Calling it again returns the same handle instead of opening a new connection.
 */
async function connectDb(uri) {
  if (db) return db;

  // Fail within 10 s (instead of the default 30 s) if Atlas can't be reached.
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  await client.connect();

  const database = client.db();
  await database.command({ ping: 1 }); // proves the credentials actually work
  console.log('Using database:', database.databaseName);

  await ensureIndexes(database);

  db = database;
  return db;
}

/** Returns the database handle. Only valid after connectDb() has succeeded. */
function getDb() {
  if (!db) {
    throw new Error('Database not connected. Call connectDb() first.');
  }
  return db;
}

function getUsersCollection() {
  return getDb().collection('users');
}

function getSessionsCollection() {
  return getDb().collection('sessions');
}

function getTasksCollection() {
  return getDb().collection('tasks');
}

module.exports = {
  connectDb,
  getUsersCollection,
  getSessionsCollection,
  getTasksCollection,
};
