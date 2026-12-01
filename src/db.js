const { MongoClient } = require('mongodb');

const COLLECTION_NAME = 'tasks';

let db = null;

/**
 * Connects to MongoDB once and caches the database handle.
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

  db = database;
  return db;
}

/** Returns the tasks collection. Only valid after connectDb() has succeeded. */
function getTasksCollection() {
  if (!db) {
    throw new Error('Database not connected. Call connectDb() first.');
  }
  return db.collection(COLLECTION_NAME);
}

module.exports = { connectDb, getTasksCollection };