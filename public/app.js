'use strict';

/* =====================================================================
   Task Planner frontend

   Sections:
     1. HELPERS   api(), messages, icons, confirm panel, view switching
     2. AUTH      login, register, logout (with confirmation)
     3. TASKS     task view: loading, filtering, rendering, creating,
                  editing, changing status, deleting (with confirmation),
                  60-second refresh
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

/* ----- Icons: small inline SVGs, so no icon library or image files are needed ----- */

const SVG_NS = 'http://www.w3.org/2000/svg';

// [tag, value] pairs: a polyline takes "points", everything else takes a path "d".
const ICON_SHAPES = {
  edit: [
    ['path', 'M12 20h9'],
    ['path', 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z'],
  ],
  trash: [
    ['polyline', '3 6 5 6 21 6'],
    ['path', 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6'],
    ['path', 'M10 11v6'],
    ['path', 'M14 11v6'],
    ['path', 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2'],
  ],
};

function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  for (const [tag, value] of ICON_SHAPES[name]) {
    const shape = document.createElementNS(SVG_NS, tag);
    shape.setAttribute(tag === 'polyline' ? 'points' : 'd', value);
    svg.appendChild(shape);
  }
  return svg;
}

/* ----- Confirmation panel (Delete, Log out) ----- */

/**
 * Opens the shared <dialog> and resolves to true (confirmed) or false
 * (Cancel, Esc key, click on the dimmed backdrop, or the dialog was closed by the app).
 * Texts are set with textContent, so a task title can never be read as HTML.
 */
function confirmAction({ title, message, confirmLabel, danger = true }) {
  const dialog = $('confirm-dialog');
  if (dialog.open) return Promise.resolve(false);

  $('confirm-title').textContent = title;
  $('confirm-message').textContent = message;
  const ok = $('confirm-ok');
  ok.textContent = confirmLabel;
  ok.classList.toggle('btn-danger-solid', danger);
  ok.classList.toggle('btn-primary', !danger);

  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    dialog.returnValue = ''; // Esc leaves this empty, which counts as "cancel"
    dialog.showModal();
    $('confirm-cancel').focus(); // the safe choice is focused first
  });
}

function closeConfirm() {
  const dialog = $('confirm-dialog');
  if (dialog.open) dialog.close('cancel');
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

  const generation = viewGeneration;
  const confirmed = await confirmAction({
    title: 'Log out?',
    message: 'You will need to log in again to see your tasks.',
    confirmLabel: 'Log out',
    danger: false,
  });
  if (!confirmed || generation !== viewGeneration) return;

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
const FILTER_LABELS = { ...ALERT_LABELS, done: 'Done' };
const STATUS_LABELS = { todo: 'To do', 'in-progress': 'In progress', done: 'Done' };
const PRIORITY_LABELS = { low: 'Low', medium: 'Medium', high: 'High' };
// Short date for cards, e.g. "Dec 10, 2026, 9:00 AM" (in the user's own language and time zone).
const DUE_FORMAT = { dateStyle: 'medium', timeStyle: 'short' };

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

/** The tasks from the last successful fetch. Filtering happens on this copy. */
let currentTasks = [];

/** 'overdue' | 'due-soon' | 'upcoming' | 'done' | null (show everything). */
let activeFilter = null;

/** _id of the task being edited in the form, or null when the form creates a task. */
let editingId = null;

function enterTaskView(username) {
  viewGeneration += 1;
  $('current-username').textContent = username;
  showView('tasks');
  onEnterTaskView();
}

function leaveTaskView() {
  viewGeneration += 1;
  closeConfirm(); // never leave a Delete / Log out panel open over the login screen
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
  currentTasks = [];
  activeFilter = null;
  editingId = null;
  syncFormMode();
  drawList();
  $('empty-state').hidden = true; // nothing has been loaded yet, so no "No tasks" text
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

  // The task being edited can disappear (deleted on another device). Leave edit mode.
  if (editingId !== null && !findTask(editingId)) {
    exitEditMode();
    setFormOpen(false);
    showMessage($('error-banner'), ['The task you were editing no longer exists.']);
  }
}

function findTask(id) {
  return currentTasks.find((task) => task._id === id);
}

/** 'done' tasks are grouped by status; the rest by their computed alertStatus. */
function taskState(task) {
  return task.status === 'done' ? 'done' : task.alertStatus;
}

function renderTasks(tasks) {
  currentTasks = tasks;
  drawList();
  updateSummary(tasks);
}

/** Draws the cards for the current filter, plus the right empty message. */
function drawList() {
  const visible = activeFilter
    ? currentTasks.filter((task) => taskState(task) === activeFilter)
    : currentTasks;

  $('task-list').replaceChildren(...visible.map(renderTask));

  const empty = $('empty-state');
  if (visible.length === 0) {
    empty.textContent = currentTasks.length === 0
      ? 'No tasks yet. Add your first task using the form.'
      : `No ${FILTER_LABELS[activeFilter].toLowerCase()} tasks right now.`;
    empty.hidden = false;
  } else {
    empty.hidden = true;
  }
  syncFilterUI();
}

/** The chips above the list: how many tasks are overdue, due soon, upcoming, done. Always counts all tasks. */
function updateSummary(tasks) {
  const counts = { overdue: 0, 'due-soon': 0, upcoming: 0, done: 0 };
  for (const task of tasks) {
    const key = taskState(task);
    if (Object.hasOwn(counts, key)) counts[key] += 1;
  }
  $('count-overdue').textContent = counts.overdue;
  $('count-due-soon').textContent = counts['due-soon'];
  $('count-upcoming').textContent = counts.upcoming;
  $('count-done').textContent = counts.done;
}

/* ----- Filter chips ----- */

/** Clicking the active chip again clears the filter. */
function toggleFilter(key) {
  activeFilter = activeFilter === key ? null : key;
  drawList();
}

/** Marks the active chip (aria-pressed also drives its CSS) and shows or hides the hint. */
function syncFilterUI() {
  for (const chip of document.querySelectorAll('#summary [data-filter]')) {
    chip.setAttribute('aria-pressed', String(chip.dataset.filter === activeFilter));
  }
  const hint = $('filter-hint');
  if (activeFilter) {
    hint.textContent = `Showing ${FILTER_LABELS[activeFilter].toLowerCase()} tasks only. Click the highlighted count again to show all.`;
    hint.hidden = false;
  } else {
    hint.textContent = '';
    hint.hidden = true;
  }
}

/* ----- List / grid layout ----- */

function setLayout(grid) {
  $('task-list').classList.toggle('task-list--grid', grid);
  $('view-list').setAttribute('aria-pressed', String(!grid));
  $('view-grid').setAttribute('aria-pressed', String(grid));
}

/* ----- Task cards ----- */

/** Badge text always matches its color, so meaning never depends on color alone. */
function makeBadge(task) {
  const key = taskState(task);
  const label = FILTER_LABELS[key];
  return label ? el('span', `badge badge--${key}`, label) : null;
}

/** Builds one task card. The structure matches the CSS comment above .task-list. */
function renderTask(task) {
  const state = taskState(task);
  let className = 'task';
  if (Object.hasOwn(FILTER_LABELS, state)) className += ` task--${state}`;
  if (task._id === editingId) className += ' task--editing';

  const li = el('li', className);
  li.dataset.id = task._id; // the handlers read this to know which task to change

  const titleRow = el('div', 'task-title-row');
  const badge = makeBadge(task);
  if (badge) titleRow.appendChild(badge);
  titleRow.appendChild(el('span', 'task-title', task.title));

  const main = el('div', 'task-main');
  main.appendChild(titleRow);
  if (task.description) {
    const desc = el('p', 'task-desc', task.description);
    desc.title = task.description; // grid cards clamp the text; hovering shows all of it
    main.appendChild(desc);
  }

  const meta = el('p', 'task-meta');
  meta.appendChild(el('span', '', `Due: ${new Date(task.dueDate).toLocaleString([], DUE_FORMAT)}`));
  meta.appendChild(el('span', '', `Priority: ${PRIORITY_LABELS[task.priority] || task.priority}`));
  main.appendChild(meta);

  // Status select (PATCH), Edit and Delete icon buttons. All three are handled by
  // event delegation on #task-list (see init), so no listener is added here.
  const select = el('select', 'status-select');
  select.setAttribute('aria-label', `Status of ${task.title}`);
  for (const [value, label] of Object.entries(STATUS_LABELS)) {
    const option = el('option', '', label);
    option.value = value;
    option.selected = value === task.status;
    select.appendChild(option);
  }

  const edit = el('button', 'icon-btn btn-edit');
  edit.type = 'button';
  edit.title = 'Edit task';
  edit.setAttribute('aria-label', `Edit ${task.title}`);
  edit.appendChild(icon('edit'));

  const del = el('button', 'icon-btn icon-btn--danger btn-delete');
  del.type = 'button';
  del.title = 'Delete task';
  del.setAttribute('aria-label', `Delete ${task.title}`);
  del.appendChild(icon('trash'));

  const actions = el('div', 'task-actions');
  actions.append(select, edit, del);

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

/* ----- Edit mode: the create form is reused to change an existing task ----- */

/** The form's heading, submit label and Cancel button follow editingId. */
function syncFormMode() {
  const editing = editingId !== null;
  $('form-heading').textContent = editing ? 'Edit task' : 'Add a task';
  $('task-submit').textContent = editing ? 'Save changes' : 'Add task';
  $('task-cancel').hidden = !editing;
  $('task-form-card').classList.toggle('is-editing', editing);
}

/** ISO (UTC) string -> "YYYY-MM-DDTHH:mm" in the user's local time, the format datetime-local needs. */
function toLocalInputValue(iso) {
  const date = new Date(iso);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function startEdit(id) {
  const task = findTask(id);
  if (!task) return;
  const form = $('task-form');

  editingId = id;
  form.elements.title.value = task.title;
  form.elements.description.value = task.description || '';
  form.elements.dueDate.value = toLocalInputValue(task.dueDate);
  form.elements.priority.value = task.priority;
  // Status is not in the form: it stays on the card's dropdown.

  clearMessage($('task-form-message'));
  syncFormMode();
  drawList(); // marks the card being edited
  const card = $('task-list').querySelector('.task--editing');
  if (card) card.classList.add('task--lift-in'); // one-time lift animation
  setFormOpen(true); // on phones the form is hidden until opened
  $('task-form-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  form.elements.title.focus();
}

/** Back to "create" mode with an empty form. Callers decide whether to close the mobile form. */
function exitEditMode() {
  editingId = null;
  $('task-form').reset();
  clearMessage($('task-form-message'));
  syncFormMode();
  drawList();
}

function handleCancelEdit() {
  exitEditMode();
  setFormOpen(false);
}

/* ----- Create or save a task ----- */

async function handleTaskSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $('task-submit');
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
  const idAtSubmit = editingId; // remember the mode this request started in
  const method = idAtSubmit ? 'PATCH' : 'POST';
  const path = idAtSubmit ? `/api/tasks/${idAtSubmit}` : '/api/tasks';

  setBusy(submit, true, idAtSubmit ? 'Saving...' : 'Adding...');
  const res = await api(method, path, body);
  setBusy(submit, false);
  if (generation !== viewGeneration) return; // logged out while waiting
  syncFormMode(); // setBusy restored the old label; make it match the current mode

  if (res.status === 401) {
    expireSession();
    return;
  }
  if (res.status === 404 && idAtSubmit) {
    // The task was deleted meanwhile (for example in another tab).
    exitEditMode();
    setFormOpen(false);
    await loadTasks();
    if (generation === viewGeneration) {
      showMessage($('error-banner'), ['That task no longer exists.']);
    }
    return;
  }
  if (!res.ok) {
    showMessage(message, messagesFor(res)); // 400 details, one line each
    return;
  }

  exitEditMode(); // also empties the form
  setFormOpen(false);
  await loadTasks();
}

/* ----- Change status, delete ----- */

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

async function handleListClick(event) {
  const editButton = event.target.closest('.btn-edit');
  if (editButton) {
    startEdit(editButton.closest('.task').dataset.id);
    return;
  }

  const deleteButton = event.target.closest('.btn-delete');
  if (!deleteButton) return;

  const id = deleteButton.closest('.task').dataset.id;
  const task = findTask(id);
  const generation = viewGeneration;

  const confirmed = await confirmAction({
    title: 'Delete this task?',
    message: `"${task ? task.title : 'This task'}" will be permanently deleted. This cannot be undone.`,
    confirmLabel: 'Delete',
  });
  if (!confirmed || generation !== viewGeneration) return;

  // If the task being deleted is open in the form, close the form first.
  if (editingId === id) {
    exitEditMode();
    setFormOpen(false);
  }
  runTaskAction(deleteButton, 'DELETE', id);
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

/* ----- Dark / light theme (the saved choice is applied earlier by theme.js) ----- */

function applyTheme(theme, save) {
  document.documentElement.dataset.theme = theme;
  for (const button of document.querySelectorAll('[data-theme-toggle]')) {
    button.setAttribute('aria-pressed', String(theme === 'dark'));
    button.title = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  }
  if (save) {
    try {
      localStorage.setItem('theme', theme); // a display preference only, never a token
    } catch {
      // storage blocked: the choice just lasts until the page closes
    }
  }
}

function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
}

function init() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', false);
  for (const button of document.querySelectorAll('[data-theme-toggle]')) {
    button.addEventListener('click', toggleTheme);
  }

  $('login-form').addEventListener('submit', makeAuthHandler('/api/auth/login', 'login-message'));
  $('register-form').addEventListener('submit', makeAuthHandler('/api/auth/register', 'register-message'));

  // "Register" / "Log in" links under the forms (event delegation on the auth view)
  $('auth-view').addEventListener('click', (event) => {
    const target = event.target.closest('[data-switch]');
    if (target) showAuthForm(target.dataset.switch);
  });

  $('logout-button').addEventListener('click', handleLogout);
  $('toggle-form').addEventListener('click', toggleForm);

  // Create / edit form
  $('task-form').addEventListener('submit', handleTaskSubmit);
  $('task-cancel').addEventListener('click', handleCancelEdit);

  // Task cards: status select, Edit and Delete icons
  $('task-list').addEventListener('change', handleListChange);
  $('task-list').addEventListener('click', handleListClick);

  // Filter chips and the List / Grid switch
  $('summary').addEventListener('click', (event) => {
    const chip = event.target.closest('[data-filter]');
    if (chip) toggleFilter(chip.dataset.filter);
  });
  $('view-list').addEventListener('click', () => setLayout(false));
  $('view-grid').addEventListener('click', () => setLayout(true));

  // Clicking the dimmed area around the confirmation panel cancels it. The padding
  // is on the inner form, so only a click on the backdrop has the dialog as its target.
  $('confirm-dialog').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) closeConfirm();
  });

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
