/**
 * End-to-end API tests for spec sections 13.1 to 13.5.
 * Uses only Node built-ins (node:test, fetch). Runs against a live server:
 *
 *   npm start                          (in one terminal)
 *   npm test                           (in another)
 *   BASE_URL=https://<your-app>.onrender.com npm test    (against Render)
 *
 * Every run registers fresh users (test_alice_<run>, test_bob_<run>), so it can
 * be repeated without 409 errors. The tests depend on each other and must run
 * in order, which node:test does inside one describe block.
 */
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const RUN = Date.now().toString(36);
const ALICE = { username: `test_alice_${RUN}`, password: 'correct-horse-1' };
const BOB = { username: `test_bob_${RUN}`, password: 'battery-staple-2' };
const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** Sends a request. `body` is JSON-encoded; `rawBody` is sent as-is (for malformed JSON). */
async function call(method, path, { body, rawBody, cookie } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (rawBody !== undefined) {
    headers['Content-Type'] = JSON_HEADERS['Content-Type'];
    payload = rawBody;
  } else if (body !== undefined) {
    headers['Content-Type'] = JSON_HEADERS['Content-Type'];
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE_URL + path, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON body; leave json as null
  }
  return { status: res.status, json, text, headers: res.headers };
}

/** The raw "Set-Cookie" line for sid, or null. */
function setCookieLine(res) {
  return res.headers.getSetCookie().find((c) => c.startsWith('sid=')) || null;
}

/** "sid=<token>", ready to send back in a Cookie header. */
function sidCookie(res) {
  const line = setCookieLine(res);
  assert.ok(line, 'expected a Set-Cookie header for sid');
  return line.split(';')[0];
}

function expectStatus(res, status, label) {
  assert.equal(res.status, status, `${label}: expected ${status}, got ${res.status} (${res.text})`);
}

/** Nothing secret may ever appear in a response. */
function expectNoSecrets(res) {
  assert.ok(!res.text.includes('passwordHash'), 'response leaked passwordHash');
  assert.ok(!res.text.includes('userId'), 'response leaked userId');
  assert.ok(!res.text.includes(ALICE.password), 'response leaked a password');
}

const isoFromNow = (ms) => new Date(Date.now() + ms).toISOString();
const HOUR = 60 * 60 * 1000;

describe('Task Planner API', () => {
  let aliceCookie;
  let bobCookie;
  let taskId;
  let alertIds = {};

  // Render's free tier can take about a minute to wake up.
  before(async () => {
    const deadline = Date.now() + 90_000;
    for (;;) {
      try {
        const res = await fetch(`${BASE_URL}/health`);
        if (res.status === 200) return;
      } catch {
        // server not reachable yet
      }
      if (Date.now() > deadline) throw new Error(`Server at ${BASE_URL} did not become healthy in 90 s`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  });

  describe('13.1 auth', () => {
    it('register -> 201, session cookie with safe flags, no secrets', async () => {
      const res = await call('POST', '/api/auth/register', { body: ALICE });
      expectStatus(res, 201, 'register');
      assert.deepEqual(res.json, { username: ALICE.username });
      const line = setCookieLine(res);
      assert.ok(line, 'Set-Cookie sid missing');
      assert.match(line, /HttpOnly/i);
      assert.match(line, /SameSite=Lax/i);
      assert.match(line, /Path=\//i);
      if (BASE_URL.startsWith('https://')) assert.match(line, /Secure/i);
      expectNoSecrets(res);
    });

    it('same username again -> 409', async () => {
      const res = await call('POST', '/api/auth/register', { body: ALICE });
      expectStatus(res, 409, 'duplicate register');
      assert.deepEqual(res.json, { error: 'Username already taken' });
    });

    it('short password -> 400', async () => {
      const res = await call('POST', '/api/auth/register', {
        body: { username: `test_carol_${RUN}`, password: 'short' },
      });
      expectStatus(res, 400, 'short password');
      assert.equal(res.json.error, 'Validation failed');
      assert.ok(Array.isArray(res.json.details));
    });

    it('invalid username -> 400', async () => {
      const res = await call('POST', '/api/auth/register', {
        body: { username: 'a b!', password: 'correct-horse-1' },
      });
      expectStatus(res, 400, 'invalid username');
    });

    it('malformed JSON -> 400', async () => {
      const res = await call('POST', '/api/auth/register', { rawBody: '{"username":' });
      expectStatus(res, 400, 'malformed JSON');
    });

    it('wrong password and unknown user -> 401 with identical bodies', async () => {
      const wrong = await call('POST', '/api/auth/login', {
        body: { username: ALICE.username, password: 'wrong-password' },
      });
      const unknown = await call('POST', '/api/auth/login', {
        body: { username: `test_nobody_${RUN}`, password: 'wrong-password' },
      });
      expectStatus(wrong, 401, 'wrong password');
      expectStatus(unknown, 401, 'unknown user');
      assert.equal(wrong.text, unknown.text);
      assert.deepEqual(wrong.json, { error: 'Invalid username or password' });
    });

    it('login missing a field -> 400', async () => {
      const res = await call('POST', '/api/auth/login', { body: { username: ALICE.username } });
      expectStatus(res, 400, 'login missing password');
    });

    it('login -> 200 and a fresh cookie', async () => {
      const res = await call('POST', '/api/auth/login', { body: ALICE });
      expectStatus(res, 200, 'login');
      assert.deepEqual(res.json, { username: ALICE.username });
      aliceCookie = sidCookie(res);
    });

    it('me with cookie -> 200; without cookie -> 401', async () => {
      const ok = await call('GET', '/api/auth/me', { cookie: aliceCookie });
      expectStatus(ok, 200, 'me with cookie');
      assert.deepEqual(ok.json, { username: ALICE.username });
      expectNoSecrets(ok);

      const no = await call('GET', '/api/auth/me');
      expectStatus(no, 401, 'me without cookie');
    });
  });

  describe('13.2 tasks (as alice)', () => {
    it('health -> 200', async () => {
      const res = await call('GET', '/health');
      expectStatus(res, 200, 'health');
      assert.deepEqual(res.json, { status: 'ok' });
    });

    it('GET tasks -> 200 and an empty array for a fresh user', async () => {
      const res = await call('GET', '/api/tasks', { cookie: aliceCookie });
      expectStatus(res, 200, 'list');
      assert.deepEqual(res.json, []);
    });

    it('POST valid -> 201 with computed alertStatus and no userId', async () => {
      const res = await call('POST', '/api/tasks', {
        cookie: aliceCookie,
        body: { title: 'Write reflection', dueDate: '2026-12-10T09:00:00.000Z', priority: 'high' },
      });
      expectStatus(res, 201, 'create');
      assert.equal(res.json.title, 'Write reflection');
      assert.equal(res.json.priority, 'high');
      assert.equal(res.json.status, 'todo');
      assert.equal(typeof res.json._id, 'string');
      assert.ok('alertStatus' in res.json);
      expectNoSecrets(res);
    });

    it('POST ignores a client-supplied userId, _id and createdAt', async () => {
      const res = await call('POST', '/api/tasks', {
        cookie: aliceCookie,
        body: {
          title: 'Second task',
          dueDate: '2026-12-12T09:00:00.000Z',
          userId: '000000000000000000000000',
          _id: '000000000000000000000001',
          createdAt: '1999-01-01T00:00:00.000Z',
        },
      });
      expectStatus(res, 201, 'create second');
      assert.notEqual(res.json._id, '000000000000000000000001');
      assert.notEqual(res.json.createdAt, '1999-01-01T00:00:00.000Z');
      expectNoSecrets(res);
      taskId = res.json._id;
    });

    it('POST missing title -> 400 with details', async () => {
      const res = await call('POST', '/api/tasks', {
        cookie: aliceCookie,
        body: { dueDate: '2026-12-10T09:00:00.000Z' },
      });
      expectStatus(res, 400, 'missing title');
      assert.ok(res.json.details.includes('title is required'));
    });

    it('POST invalid date -> 400', async () => {
      const res = await call('POST', '/api/tasks', {
        cookie: aliceCookie,
        body: { title: 'Bad date', dueDate: 'not-a-date' },
      });
      expectStatus(res, 400, 'invalid date');
    });

    it('POST invalid priority -> 400', async () => {
      const res = await call('POST', '/api/tasks', {
        cookie: aliceCookie,
        body: { title: 'Bad priority', dueDate: '2026-12-10T09:00:00.000Z', priority: 'urgent' },
      });
      expectStatus(res, 400, 'invalid priority');
    });

    it('POST malformed JSON -> 400', async () => {
      const res = await call('POST', '/api/tasks', { cookie: aliceCookie, rawBody: '{"title":' });
      expectStatus(res, 400, 'malformed JSON');
    });

    it('PATCH status -> 200', async () => {
      const res = await call('PATCH', `/api/tasks/${taskId}`, {
        cookie: aliceCookie,
        body: { status: 'done' },
      });
      expectStatus(res, 200, 'patch');
      assert.equal(res.json.status, 'done');
      assert.equal(res.json.alertStatus, null);
    });

    it('PATCH with no updatable field -> 400', async () => {
      const res = await call('PATCH', `/api/tasks/${taskId}`, { cookie: aliceCookie, body: {} });
      expectStatus(res, 400, 'empty patch');
    });

    it('PATCH malformed id -> 400', async () => {
      const res = await call('PATCH', '/api/tasks/abc', { cookie: aliceCookie, body: { status: 'done' } });
      expectStatus(res, 400, 'malformed id');
    });

    it('PATCH unknown but valid id -> 404', async () => {
      const res = await call('PATCH', '/api/tasks/000000000000000000000000', {
        cookie: aliceCookie,
        body: { status: 'done' },
      });
      expectStatus(res, 404, 'unknown id');
    });

    it('unknown API path -> 404 JSON (not 401)', async () => {
      const res = await call('GET', '/api/nope');
      expectStatus(res, 404, 'unknown path');
      assert.deepEqual(res.json, { error: 'Not found' });
    });
  });

  describe('13.3 access control', () => {
    it('no cookie -> 401 on every task route', async () => {
      const dueDate = '2026-12-10T09:00:00.000Z';
      const results = [
        await call('GET', '/api/tasks'),
        await call('POST', '/api/tasks', { body: { title: 'x', dueDate } }),
        await call('PATCH', `/api/tasks/${taskId}`, { body: { status: 'done' } }),
        await call('DELETE', `/api/tasks/${taskId}`),
      ];
      results.forEach((res, i) => {
        expectStatus(res, 401, `no-cookie request #${i + 1}`);
        assert.deepEqual(res.json, { error: 'Authentication required' });
      });
    });

    it('a made-up cookie -> 401', async () => {
      const res = await call('GET', '/api/tasks', { cookie: 'sid=not-a-real-token' });
      expectStatus(res, 401, 'fake cookie');
    });
  });

  describe('13.4 isolation, delete and logout', () => {
    it('register bob -> 201', async () => {
      const res = await call('POST', '/api/auth/register', { body: BOB });
      expectStatus(res, 201, 'register bob');
      bobCookie = sidCookie(res);
    });

    it("bob sees none of alice's tasks -> 200 []", async () => {
      const res = await call('GET', '/api/tasks', { cookie: bobCookie });
      expectStatus(res, 200, 'bob list');
      assert.deepEqual(res.json, []);
    });

    it("bob cannot change or delete alice's task -> 404 for both", async () => {
      const patch = await call('PATCH', `/api/tasks/${taskId}`, {
        cookie: bobCookie,
        body: { status: 'in-progress' },
      });
      expectStatus(patch, 404, 'bob patch');
      const del = await call('DELETE', `/api/tasks/${taskId}`, { cookie: bobCookie });
      expectStatus(del, 404, 'bob delete');
    });

    it('alice still has the task, unchanged by bob', async () => {
      const res = await call('GET', '/api/tasks', { cookie: aliceCookie });
      expectStatus(res, 200, 'alice list');
      const task = res.json.find((t) => t._id === taskId);
      assert.ok(task, "alice's task is missing");
      assert.equal(task.status, 'done'); // set in 13.2; bob's attempt to change it failed
      expectNoSecrets(res);
    });

    it('alice deletes it -> 204, then again -> 404', async () => {
      const first = await call('DELETE', `/api/tasks/${taskId}`, { cookie: aliceCookie });
      expectStatus(first, 204, 'delete');
      const second = await call('DELETE', `/api/tasks/${taskId}`, { cookie: aliceCookie });
      expectStatus(second, 404, 'delete again');
    });

    it('logout -> 204 and the old cookie stops working', async () => {
      const oldCookie = aliceCookie;
      const out = await call('POST', '/api/auth/logout', { cookie: oldCookie });
      expectStatus(out, 204, 'logout');
      const replay = await call('GET', '/api/auth/me', { cookie: oldCookie });
      expectStatus(replay, 401, 'replayed cookie');
      const replayTasks = await call('GET', '/api/tasks', { cookie: oldCookie });
      expectStatus(replayTasks, 401, 'replayed cookie on tasks');
    });

    it('logout without a session -> 204', async () => {
      const res = await call('POST', '/api/auth/logout');
      expectStatus(res, 204, 'logout without session');
    });

    it('log alice back in for the alert tests', async () => {
      const res = await call('POST', '/api/auth/login', { body: ALICE });
      expectStatus(res, 200, 'login again');
      aliceCookie = sidCookie(res);
    });
  });

  describe('13.5 alert states', () => {
    it('creates overdue, due-soon and upcoming tasks and computes each alertStatus', async () => {
      const specs = [
        ['past', -24 * HOUR],
        ['soon', 2 * HOUR],
        ['later', 5 * 24 * HOUR],
      ];
      for (const [name, offset] of specs) {
        const res = await call('POST', '/api/tasks', {
          cookie: aliceCookie,
          body: { title: `alert-${name}`, dueDate: isoFromNow(offset) },
        });
        expectStatus(res, 201, `create alert-${name}`);
        alertIds[name] = res.json._id;
      }

      const list = await call('GET', '/api/tasks', { cookie: aliceCookie });
      expectStatus(list, 200, 'list alerts');
      const byTitle = Object.fromEntries(list.json.map((t) => [t.title, t.alertStatus]));
      assert.equal(byTitle['alert-past'], 'overdue');
      assert.equal(byTitle['alert-soon'], 'due-soon');
      assert.equal(byTitle['alert-later'], 'upcoming');

      // Tasks come back ordered by dueDate ascending.
      const dates = list.json.map((t) => t.dueDate);
      assert.deepEqual(dates, [...dates].sort());
    });

    it('marking the overdue task done clears its alertStatus', async () => {
      const patch = await call('PATCH', `/api/tasks/${alertIds.past}`, {
        cookie: aliceCookie,
        body: { status: 'done' },
      });
      expectStatus(patch, 200, 'mark done');

      const list = await call('GET', '/api/tasks', { cookie: aliceCookie });
      const task = list.json.find((t) => t._id === alertIds.past);
      assert.equal(task.alertStatus, null);
    });
  });
});
