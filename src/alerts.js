const DUE_SOON_WINDOW_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Computes the alert state of a task. Pure function: no database, no clock
 * access except the default argument, so tests can pass a fixed `now`.
 *
 * Order matters: done > overdue > due-soon > upcoming.
 * Returns null when no alert applies (task is done).
 */
function getAlertStatus(task, now = new Date()) {
  if (task.status === 'done') return null;

  const dueMs = new Date(task.dueDate).getTime();
  const nowMs = now.getTime();

  if (dueMs < nowMs) return 'overdue';
  if (dueMs - nowMs <= DUE_SOON_WINDOW_HOURS * HOUR_MS) return 'due-soon';
  return 'upcoming';
}

module.exports = { getAlertStatus, DUE_SOON_WINDOW_HOURS };
