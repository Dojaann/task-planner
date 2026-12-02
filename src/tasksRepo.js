const { ObjectId } = require('mongodb');
const { getTasksCollection } = require('./db');

/** All tasks, soonest due date first. */
async function listTasks() {
  return getTasksCollection().find({}).sort({ dueDate: 1 }).toArray();
}

/** Inserts a validated task, adds createdAt, returns the stored document. */
async function createTask(fields) {
  const doc = { ...fields, createdAt: new Date().toISOString() };
  const { insertedId } = await getTasksCollection().insertOne(doc);
  return { _id: insertedId, ...doc };
}

/** Applies the given fields. Returns the updated document, or null if no task has that id. */
async function updateTask(id, fields) {
  return getTasksCollection().findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: fields },
    { returnDocument: 'after' }
  );
}

/** Returns true if a task was deleted, false if no task has that id. */
async function deleteTask(id) {
  const { deletedCount } = await getTasksCollection().deleteOne({ _id: new ObjectId(id) });
  return deletedCount === 1;
}

module.exports = { listTasks, createTask, updateTask, deleteTask };
