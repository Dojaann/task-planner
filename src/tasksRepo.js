const { ObjectId } = require('mongodb');
const { getTasksCollection } = require('./db');

// Every function takes the owner's userId (an ObjectId) as its first argument
// and puts it in the query filter, so one user can never read, change or
// delete another user's task, even if they guess its id.

/** One user's tasks, soonest due date first. */
async function listTasks(userId) {
  return getTasksCollection().find({ userId }).sort({ dueDate: 1 }).toArray();
}

/**
 * Inserts a validated task owned by userId, adds createdAt, returns the stored document.
 * userId is written after the spread so it can never be overridden by `fields`.
 */
async function createTask(userId, fields) {
  const doc = { ...fields, userId, createdAt: new Date().toISOString() };
  const { insertedId } = await getTasksCollection().insertOne(doc);
  return { _id: insertedId, ...doc };
}

/**
 * Applies the given fields to the user's task.
 * Returns the updated document, or null if this user has no task with that id.
 */
async function updateTask(userId, id, fields) {
  return getTasksCollection().findOneAndUpdate(
    { _id: new ObjectId(id), userId },
    { $set: fields },
    { returnDocument: 'after' }
  );
}

/** Returns true if the user's task was deleted, false if this user has no task with that id. */
async function deleteTask(userId, id) {
  const { deletedCount } = await getTasksCollection().deleteOne({ _id: new ObjectId(id), userId });
  return deletedCount === 1;
}

module.exports = { listTasks, createTask, updateTask, deleteTask };
