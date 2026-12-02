'use strict';

/* =====================================================================
   Task Planner frontend

   Sections:
     1. HELPERS   api(), messages, view switching
     2. AUTH      login, register, logout
     3. TASKS     task view: loading, rendering, creating, changing,
                  deleting, 60-second refresh
     4. STARTUP   page-load check and event wiring
   ===================================================================== */


/* ============================== 1. HELPERS ============================== */

const RETRY_MS = 4000;
const REFRESH_MS = 60 * 1000;
const MSG_WAKING = 'Server may be waking up, retrying...';
const MSG_SERVER = 'Something went wrong, please try again.';

const $ = (id) => document.getElementById(id);

/** Creates an element; the text goes in with textContent, so it can never be read as HTML. */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * The only place that calls fetch. Never throws.
 * Returns { ok, status, data }; status 0 means the server could not be reached.
 * Same-origin fetch sends the httpOnly "sid" cookie by itself.
 */
async function api(method, path, body) {
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  try {
    const res = await fetch(path, options);
    const text = await res.text(); // a 204 has an empty body, so never call res.json() directly
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null; // not JSON (for example an HTML error page)
      }
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

/** Turns a failed api() result into a list of lines to show the user. */
function messagesFor(res) {
  if (res.status === 0) return [MSG_WAKING];
  if (res.status >= 500) return [MSG_SERVER];
  const data = res.data;
  if (data && Array.isArray(data.details) && data.details.length > 0) return data.details.map(String);
  if (data && typeof data.error === 'string') return [data.error];
  return [MSG_SERVER];
}

/** Shows lines of text in a message or banner element. textContent only, never innerHTML. */
function showMessage(target, lines) {
  target.replaceChildren();
  for (const line of lines) {
    target.appendChild(el('p', '', line));
  }
  target.hidden = false;
}

function clearMessage(target) {
  target.replaceChildren();
  target.hidden = true;
}

/** Disables a button and swaps its label while a request is in flight. */
function setBusy(button, busy, label) {
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = label;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.label || button.textContent;
    button.disabled = false;
  }
}

const VIEW_IDS = { startup: 'startup-view', auth: 'auth-view', tasks: 'task-view' };

/** Shows exactly one of the three views. */
function showView(name) {
  for (const [key, id] of Object.entries(VIEW_IDS)) {
    $(id).hidden = key !== name;
  }
}


/* ============================== 2. AUTH ============================== */

function showAuthForm(which) {
  $('login-form').hidden = which !== 'login';
  $('register-form').hidden = which !== 'register';
  clearMessage($('login-message'));
  clearMessage($('register-message'));
}

/** Shows the login screen, optionally with a notice such as "Session expired...". */
function showAuthView(notice) {
  showView('auth');
  showAuthForm('login');
  if (notice) showMessage($('login-message'), [notice]);
}

/** Builds the submit handler for the login or register form. */
function makeAuthHandler(path, messageId) {
  return async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    if (submit.disabled) return; // a request is already running
    const message = $(messageId);
    clearMessage(message);

    const credentials = {
      username: form.elements.username.value,
      password: form.elements.password.value,
    };
    form.elements.password.value = ''; // do not keep the password in the page

    setBusy(submit, true, 'Please wait...'); // password hashing is slow on the free tier
    const res = await api('POST', path, credentials);
    setBusy(submit, false);

    if (res.ok) {
      form.reset();
      enterTaskView(res.data.username);
    } else {
      showMessage(message, messagesFor(res));
    }
  };
}

async function handleLogout() {
  const button = $('logout-button');
  if (button.disabled) return;
  setBusy(button, true, 'Please wait...');
  const res = await api('POST', '/api/auth/logout');
  setBusy(button, false);

  if (!res.ok) {
    // Stay logged in on screen: the server session may still exist.
    showMessage($('error-banner'), messagesFor(res));
    return;
  }
  leaveTaskView();
  showAuthView();
}


/* ============================== 3. TASKS ============================== */

const ALERT_LABELS = { overdue: 'Overdue', 'due-soon': 'Due soon', upcoming: 'Upcoming' };
const STATUS_LABELS = { todo: 'To do', 'in-progress': 'In progress', done: 'Done' };
const PRIORITY_LABELS = { low: 'Low', medium: 'Medium', high: 'High' };

/**
 * Counts how many times the task view was opened or closed. A request remembers
 * the number it started with; if the number changed by the time the answer
 * arrives (the user logged out, or another account logged in), the answer is
 * dropped instead of being drawn. This stops one account's tasks from showing
 * up in another account's view.
 */
let viewGeneration = 0;

/** Handle of the 60-second refresh timer, or null when it is not running. */
let refreshTimer = null;

function enterTaskView(username) {
  viewGeneration += 1;
  $('current-username').textContent = username;
  showView('tasks');
  onEnterTaskView();
}

function leaveTaskView() {
  viewGeneration += 1;
  onLeaveTaskView();
  $('current-username').textContent = '';
}

/** Step 4.7: the 60-second refresh. Only GET /api/tasks is polled, never /api/auth/me. */
function startRefresh() {
  stopRefresh(); // never run two timers
  refreshTimer = setInterval(loadTasks, REFRESH_MS);
}

function stopRefresh() {
  if (refreshTimer !== null) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
}

/** Runs when the task view opens. */
function onEnterTaskView() {
  loadTasks();
  startRefresh();
}

/** Runs when the task view closes (logout, expired session, back/forward cache). */
function onLeaveTaskView() {
  stopRefresh();
  $('task-list').replaceChildren();
  $('empty-state').hidden = true;
  $('last-updated').textContent = '\u2013';
  updateSummary([]);
  clearMessage($('error-banner'));
  clearMessage($('task-form-message'));
  $('task-form').reset();
  setFormOpen(false);
}

/** The server says the session is gone: back to the login screen with a notice. */
function expireSession() {
  leaveTaskView();
  showAuthView('Session expired, please log in again.');
}

/** Fetches the caller's tasks and draws them. The server already sorts by due date. */
async function loadTasks() {
  const generation = viewGeneration;
  const res = await api('GET', '/api/tasks');
  if (generation !== viewGeneration) return; // the view changed while we waited

  if (res.status === 401) {
    expireSession();
    return;
  }
  if (!res.ok || !Array.isArray(res.data)) {
    // Keep the list that is already on screen; the next refresh tries again.
    showMessage($('error-banner'), messagesFor(res));
    return;
  }

  clearMessage($('error-banner'));
  renderTasks(res.data);
  $('last-updated').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function renderTasks(tasks) {
  $('task-list').replaceChildren(...tasks.map(renderTask));
  $('empty-state').hidden = tasks.length > 0;
  updateSummary(tasks);
}

/** The chips above the list: how many tasks are overdue, due soon, upcoming, done. */
function updateSummary(tasks) {
  const counts = { overdue: 0, 'due-soon': 0, upcoming: 0, done: 0 };
  for (const task of tasks) {
    // Done tasks have alertStatus null, so they are counted by status instead.
    const key = task.status === 'done' ? 'done' : task.alertStatus;
    if (Object.hasOwn(counts, key)) counts[key] += 1;
  }
  $('count-overdue').textContent = counts.overdue;
  $('count-due-soon').textContent = counts['due-soon'];
  $('count-upcoming').textContent = counts.upcoming;
  $('count-done').textContent = counts.done;
}

/** Badge text always matches its color, so meaning never depends on color alone. */
function makeBadge(task) {
  let key = null;
  let label = null;
  if (task.status === 'done') {
    key = 'done';
    label = 'Done';
  } else if (ALERT_LABELS[task.alertStatus]) {
    key = task.alertStatus;
    label = ALERT_LABELS[key];
  }
  return key ? el('span', `badge badge--${key}`, label) : null;
}

/** Builds one task card. The structure matches the CSS comment above .task-list. */
function renderTask(task) {
  const li = el('li', task.status === 'done' ? 'task task--done' : 'task');
  li.dataset.id = task._id; // the handlers in step 4.6 read this to know which task to change

  const titleRow = el('div', 'task-title-row');
  const badge = makeBadge(task);
  if (badge) titleRow.appendChild(badge);
  titleRow.appendChild(el('span', 'task-title', task.title));

  const main = el('div', 'task-main');
  main.appendChild(titleRow);
  if (task.description) main.appendChild(el('p', 'task-desc', task.description));

  const meta = el('p', 'task-meta');
  meta.appendChild(el('span', '', `Due: ${new Date(task.dueDate).toLocaleString()}`));
  meta.appendChild(el('span', '', `Priority: ${PRIORITY_LABELS[task.priority] || task.priority}`));
  main.appendChild(meta);

  // Status select (PATCH) and Delete button (DELETE). Both are handled by
  // event delegation on #task-list (see init), so no listener is added here.
  const select = el('select', 'status-select');
  select.setAttribute('aria-label', `Status of ${task.title}`);
  for (const [value, label] of Object.entries(STATUS_LABELS)) {
    const option = el('option', '', label);
    option.value = value;
    option.selected = value === task.status;
    select.appendChild(option);
  }

  const del = el('button', 'btn btn-danger btn-delete', 'Delete');
  del.type = 'button';
  del.setAttribute('aria-label', `Delete ${task.title}`);

  const actions = el('div', 'task-actions');
  actions.append(select, del);

  li.append(main, actions);
  return li;
}

/** Mobile only: the "+ Add task" button opens and closes the create form. */
function setFormOpen(open) {
  $('task-form-card').classList.toggle('is-open', open);
  $('toggle-form').setAttribute('aria-expanded', String(open));
}

function toggleForm() {
  setFormOpen(!$('task-form-card').classList.contains('is-open'));
}

/* ----- Step 4.5: create a task ----- */

async function handleTaskSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  if (submit.disabled) return; // a request is already running
  const message = $('task-form-message');
  clearMessage(message);

  // new Date('') is invalid and toISOString() would throw a RangeError, so check first.
  const dueValue = form.elements.dueDate.value;
  const due = new Date(dueValue);
  if (!dueValue) {
    showMessage(message, ['dueDate is required']);
    return;
  }
  if (Number.isNaN(due.getTime())) {
    showMessage(message, ['dueDate must be a valid date']);
    return;
  }

  const body = {
    title: form.elements.title.value,
    description: form.elements.description.value,
    dueDate: due.toISOString(), // local time from the picker -> absolute UTC moment
    priority: form.elements.priority.value,
  };

  const generation = viewGeneration;
  setBusy(submit, true, 'Adding...');
  const res = await api('POST', '/api/tasks', body);
  setBusy(submit, false);
  if (generation !== viewGeneration) return; // logged out while waiting

  if (res.status === 401) {
    expireSession();
    return;
  }
  if (!res.ok) {
    showMessage(message, messagesFor(res)); // 400 details, one line each
    return;
  }

  form.reset();
  setFormOpen(false);
  await loadTasks();
}

/* ----- Step 4.6: change status, delete ----- */

/**
 * Runs one PATCH or DELETE for a task card, then redraws the list.
 * The list is always reloaded afterwards, so a failed change snaps the select
 * back to the real value. A failure message is shown after the reload,
 * because a successful reload clears the banner.
 */
async function runTaskAction(control, method, id, body) {
  const generation = viewGeneration;
  control.disabled = true;
  const res = await api(method, `/api/tasks/${id}`, body);
  if (generation !== viewGeneration) return;

  if (res.status === 401) {
    expireSession();
    return;
  }

  await loadTasks();
  if (generation !== viewGeneration) return;

  // 404 on delete means the task is already gone, which is what the user wanted.
  const harmless = method === 'DELETE' && res.status === 404;
  if (!res.ok && !harmless) {
    showMessage($('error-banner'), messagesFor(res));
  }
}

function handleListChange(event) {
  const select = event.target.closest('.status-select');
  if (!select) return;
  const card = select.closest('.task');
  runTaskAction(select, 'PATCH', card.dataset.id, { status: select.value });
}

function handleListClick(event) {
  const button = event.target.closest('.btn-delete');
  if (!button) return;
  const card = button.closest('.task');
  runTaskAction(button, 'DELETE', card.dataset.id);
}


/* ============================== 4. STARTUP ============================== */

/**
 * Page load: ask the server who is logged in.
 *   200 -> task view     401 -> login screen (the normal logged-out state)
 *   anything else (server asleep, 500) -> waiting screen, try again shortly
 */
async function boot() {
  const res = await api('GET', '/api/auth/me');

  if (res.ok) {
    enterTaskView(res.data.username);
  } else if (res.status === 401) {
    showAuthView();
  } else {
    showMessage($('startup-message'), messagesFor(res));
    showView('startup');
    setTimeout(boot, RETRY_MS);
  }
}

function init() {
  $('login-form').addEventListener('submit', makeAuthHandler('/api/auth/login', 'login-message'));
  $('register-form').addEventListener('submit', makeAuthHandler('/api/auth/register', 'register-message'));

  // "Register" / "Log in" links under the forms (event delegation on the auth view)
  $('auth-view').addEventListener('click', (event) => {
    const target = event.target.closest('[data-switch]');
    if (target) showAuthForm(target.dataset.switch);
  });

  $('logout-button').addEventListener('click', handleLogout);
  $('toggle-form').addEventListener('click', toggleForm);

  // Step 4.5 and 4.6
  $('task-form').addEventListener('submit', handleTaskSubmit);
  $('task-list').addEventListener('change', handleListChange);
  $('task-list').addEventListener('click', handleListClick);

  // Back/forward cache: when you press Back, the browser may bring the page back
  // exactly as it was left, without running any code. That could show a dashboard
  // from before logout, so in that case clear the screen and ask the server again.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    leaveTaskView();
    clearMessage($('startup-message'));
    showView('startup');
    boot();
  });

  boot();
}

init();