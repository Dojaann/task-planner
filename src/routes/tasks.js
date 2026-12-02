const express = require('express');
const { validateTask, isValidObjectId } = require('../validation');
const tasksRepo = require('../tasksRepo');
const { getAlertStatus } = require('../alerts');

const router = express.Router();

// This router is mounted behind requireAuth in server.js, so req.user.id
// (the caller's ObjectId) is always set here.

/**
 * Shapes a database document for the client: string _id plus computed alertStatus.
 * userId is dropped on purpose; clients never see it.
 */
function toResponse(task) {
  const { userId, ...rest } = task;
  return { ...rest, _id: task._id.toString(), alertStatus: getAlertStatus(task) };
}

function sendValidationError(res, details) {
  return res.status(400).json({ error: 'Validation failed', details });
}

// Express 5 forwards rejected promises from async handlers to the error
// middleware, so these handlers need no try/catch.

router.get('/', async (req, res) => {
  const tasks = await tasksRepo.listTasks(req.user.id);
  res.status(200).json(tasks.map(toResponse));
});

router.post('/', async (req, res) => {
  const { value, errors } = validateTask(req.body);
  if (errors.length > 0) return sendValidationError(res, errors);

  const task = await tasksRepo.createTask(req.user.id, value);
  res.status(201).json(toResponse(task));
});

router.patch('/:id', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid task id' });
  }

  const { value, errors } = validateTask(req.body, { partial: true });
  if (errors.length > 0) return sendValidationError(res, errors);

  // 404 both when the id does not exist and when it belongs to someone else.
  const task = await tasksRepo.updateTask(req.user.id, req.params.id, value);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  res.status(200).json(toResponse(task));
});

router.delete('/:id', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid task id' });
  }

  const deleted = await tasksRepo.deleteTask(req.user.id, req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Task not found' });

  res.status(204).end();
});

module.exports = router;
