const ALLOWED_PRIORITIES = ['low', 'medium', 'high'];
const ALLOWED_STATUSES = ['todo', 'in-progress', 'done'];
const TITLE_MAX = 100;
const DESCRIPTION_MAX = 500;
const USERNAME_MIN = 3;
const USERNAME_MAX = 30;
const USERNAME_PATTERN = /^[a-z0-9_]+$/; // applied after lowercasing
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128; // scrypt does real work per attempt; unbounded input is a cheap way to slow the server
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
 * Only whitelisted fields are copied into `value`, so _id, userId, createdAt
 * and alertStatus sent by a client are silently ignored.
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

/**
 * Validates a registration body. The username is trimmed and lowercased
 * (so "Alice" and "alice" are the same account); the password is NOT trimmed.
 * Error messages never include the password.
 * Returns { value: { username, password }, errors }.
 */
function validateRegistration(body) {
  if (!isPlainObject(body)) {
    return { value: {}, errors: ['Request body must be a JSON object'] };
  }

  const value = {};
  const errors = [];

  if (typeof body.username !== 'string') {
    errors.push('username must be a string');
  } else {
    const username = body.username.trim().toLowerCase();
    if (username.length < USERNAME_MIN || username.length > USERNAME_MAX) {
      errors.push(`username must be ${USERNAME_MIN} to ${USERNAME_MAX} characters`);
    } else if (!USERNAME_PATTERN.test(username)) {
      errors.push('username may contain only letters, digits and underscore');
    } else {
      value.username = username;
    }
  }

  if (typeof body.password !== 'string') {
    errors.push('password must be a string');
  } else if (body.password.length < PASSWORD_MIN || body.password.length > PASSWORD_MAX) {
    errors.push(`password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters`);
  } else {
    value.password = body.password;
  }

  return { value, errors };
}

/**
 * Validates a login body. Only checks that both fields are usable strings; the
 * registration rules are deliberately not re-checked (so rules can change later
 * without locking out old accounts). The one exception is the password upper
 * bound, so login cannot be used to feed scrypt unbounded input.
 * Returns { value: { username, password }, errors }.
 */
function validateLogin(body) {
  if (!isPlainObject(body)) {
    return { value: {}, errors: ['Request body must be a JSON object'] };
  }

  const value = {};
  const errors = [];

  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  if (username.length === 0) {
    errors.push('username is required');
  } else {
    value.username = username;
  }

  if (typeof body.password !== 'string' || body.password.length === 0) {
    errors.push('password is required');
  } else if (body.password.length > PASSWORD_MAX) {
    errors.push(`password must be at most ${PASSWORD_MAX} characters`);
  } else {
    value.password = body.password;
  }

  return { value, errors };
}

module.exports = { validateTask, validateRegistration, validateLogin, isValidObjectId };
