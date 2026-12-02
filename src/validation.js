const ALLOWED_PRIORITIES = ['low', 'medium', 'high'];
const ALLOWED_STATUSES = ['todo', 'in-progress', 'done'];
const TITLE_MAX = 100;
const DESCRIPTION_MAX = 500;
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True only for a 24-character hex string (the shape of a MongoDB ObjectId). */
function isValidObjectId(id) {
  return typeof id === 'string' && OBJECT_ID_PATTERN.test(id);
}

/**
 * Validates and normalizes a task request body.
 *
 *   partial = false  -> POST: title and dueDate required, defaults applied.
 *   partial = true   -> PATCH: only the fields provided are checked and returned.
 *
 * Only whitelisted fields are copied into `value`, so _id, createdAt,
 * alertStatus (and later userId) sent by a client are silently ignored.
 * Returns { value, errors }; the request is valid when errors is empty.
 */
function validateTask(body, { partial = false } = {}) {
  // Express 5 leaves req.body undefined when no JSON body was sent.
  if (!isPlainObject(body)) {
    return { value: {}, errors: ['Request body must be a JSON object'] };
  }

  const value = {};
  const errors = [];
  const has = (field) => Object.hasOwn(body, field);

  // title
  if (has('title')) {
    if (typeof body.title !== 'string') {
      errors.push('title must be a string');
    } else {
      const title = body.title.trim();
      if (title.length < 1 || title.length > TITLE_MAX) {
        errors.push(`title must be 1 to ${TITLE_MAX} characters`);
      } else {
        value.title = title;
      }
    }
  } else if (!partial) {
    errors.push('title is required');
  }

  // description
  if (has('description')) {
    if (typeof body.description !== 'string') {
      errors.push('description must be a string');
    } else if (body.description.length > DESCRIPTION_MAX) {
      errors.push(`description must be at most ${DESCRIPTION_MAX} characters`);
    } else {
      value.description = body.description;
    }
  } else if (!partial) {
    value.description = '';
  }

  // dueDate: stored as a UTC ISO string so string order equals time order
  if (has('dueDate')) {
    const parsed = typeof body.dueDate === 'string' ? new Date(body.dueDate) : null;
    if (!parsed || Number.isNaN(parsed.getTime())) {
      errors.push('dueDate must be a valid date');
    } else {
      value.dueDate = parsed.toISOString();
    }
  } else if (!partial) {
    errors.push('dueDate is required');
  }

  // priority
  if (has('priority')) {
    if (!ALLOWED_PRIORITIES.includes(body.priority)) {
      errors.push(`priority must be one of: ${ALLOWED_PRIORITIES.join(', ')}`);
    } else {
      value.priority = body.priority;
    }
  } else if (!partial) {
    value.priority = 'medium';
  }

  // status
  if (has('status')) {
    if (!ALLOWED_STATUSES.includes(body.status)) {
      errors.push(`status must be one of: ${ALLOWED_STATUSES.join(', ')}`);
    } else {
      value.status = body.status;
    }
  } else if (!partial) {
    value.status = 'todo';
  }

  if (partial && errors.length === 0 && Object.keys(value).length === 0) {
    errors.push('Provide at least one of: title, description, dueDate, priority, status');
  }

  return { value, errors };
}

module.exports = { validateTask, isValidObjectId };
