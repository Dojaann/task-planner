const { getUsersCollection } = require('./db');

/**
 * Inserts a user. `username` must already be validated and lowercased.
 * Throws the driver's duplicate-key error (code 11000) if the username is taken;
 * the route turns that into a 409. Returns the user without the password hash.
 */
async function createUser({ username, passwordHash }) {
  const doc = { username, passwordHash, createdAt: new Date().toISOString() };
  const { insertedId } = await getUsersCollection().insertOne(doc);
  return { _id: insertedId, username: doc.username, createdAt: doc.createdAt };
}

/** Full document including passwordHash. Only the login route should use this. */
async function findByUsername(username) {
  return getUsersCollection().findOne({ username });
}

/** Looks a user up by ObjectId. The password hash is excluded from the result. */
async function findById(id) {
  return getUsersCollection().findOne({ _id: id }, { projection: { passwordHash: 0 } });
}

module.exports = { createUser, findByUsername, findById };
