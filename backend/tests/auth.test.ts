import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Router } from 'express';
import session from 'express-session';
import { createApp } from '../src/app.ts';
import { createAuthRouter } from '../src/routes/auth.ts';
import { createSessionMiddleware } from '../src/session-middleware.ts';
import { openDatabase } from '../src/database/database.ts';
import { runMigrations } from '../src/database/migrations.ts';
import { registerShutdown } from '../src/server.ts';
import { SQLiteSessionStore } from '../src/session-store.ts';
import type { AuthSettings } from '../src/auth.ts';
import {
  ACCOUNT_SESSION_MS, PENDING_SESSION_MS, AUTH_COOKIE_NAME, readAuthSettings, authCookieOptions,
  setSessionDeadline, createCsrfToken, isValidCsrfToken, isAllowedOrigin,
  isAllowedCsrfBootstrap, isAllowedAuthProtocol,
} from '../src/auth.ts';

const environment = {
  GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
  SESSION_SECRET: 's'.repeat(64),
  APP_ORIGIN: 'http://localhost:5173',
};

test('reads explicit auth settings without enabling proxy trust', () => {
  const settings = readAuthSettings(environment);

  assert.equal(settings.googleClientId, environment.GOOGLE_CLIENT_ID);
  assert.equal(settings.sessionSecret, environment.SESSION_SECRET);
  assert.equal(settings.appOrigin, environment.APP_ORIGIN);
  assert.equal(settings.production, false);
  assert.deepEqual(settings.trustProxy, []);
  assert.equal(ACCOUNT_SESSION_MS, 604800000);
  assert.equal(PENDING_SESSION_MS, 900000);
  assert.equal(AUTH_COOKIE_NAME, 'mgf.sid');
});

for (const key of ['GOOGLE_CLIENT_ID', 'SESSION_SECRET', 'APP_ORIGIN']) {
  for (const value of [undefined, '', ' ']) {
    test(`rejects missing/blank ${key} (${JSON.stringify(value)}) without including secrets`, () => {
      assert.throws(() => readAuthSettings({ ...environment, [key]: value }), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message.includes(environment.SESSION_SECRET), false);
        return true;
      });
    });
  }
}

test('rejects a short signing secret', () => {
  assert.throws(() => readAuthSettings({ ...environment, SESSION_SECRET: 's'.repeat(31) }), /SESSION_SECRET/);
});

for (const origin of ['not-an-origin', 'ftp://localhost', 'http://localhost:5173/', 'http://localhost/path', 'https://user:password@example.com', 'https://example.com?query=1', 'null', '*']) {
  test(`rejects non-exact APP_ORIGIN ${origin}`, () => {
    assert.throws(() => readAuthSettings({ ...environment, APP_ORIGIN: origin }));
  });
}

test('requires HTTPS origin in production and returns secure host-only cookie options', () => {
  assert.throws(() => readAuthSettings({ ...environment, NODE_ENV: 'production' }), /HTTPS/);
  const settings = readAuthSettings({ ...environment, NODE_ENV: 'production', APP_ORIGIN: 'https://game.example.com' });

  assert.deepEqual(authCookieOptions(settings), { path: '/api', httpOnly: true, sameSite: 'lax', secure: true });
  assert.equal(isAllowedAuthProtocol(false, settings), false);
  assert.equal(isAllowedAuthProtocol(true, settings), true);
});

test('local development keeps HttpOnly/SameSite/path but permits HTTP', () => {
  const settings = readAuthSettings(environment);

  assert.deepEqual(authCookieOptions(settings), { path: '/api', httpOnly: true, sameSite: 'lax', secure: false });
  assert.equal(isAllowedAuthProtocol(false, settings), true);
});

test('accepts only explicitly configured IPv4/IPv6 proxy addresses and subnets', () => {
  const settings = readAuthSettings({ ...environment, TRUST_PROXY_CIDRS: '127.0.0.1, 10.0.0.0/24, ::1, fd00::/64' });

  assert.deepEqual(settings.trustProxy, ['127.0.0.1', '10.0.0.0/24', '::1', 'fd00::/64']);
});

for (const value of ['*', 'true', '1', 'loopback', '0.0.0.0/0', '::/0', '10.0.0.0/33', '::1/129', '::1/-1', '127.0.0.1/', '127.0.0.1/1/2']) {
  test(`rejects unsafe/invalid proxy trust ${value}`, () => {
    assert.throws(() => readAuthSettings({ ...environment, TRUST_PROXY_CIDRS: value }), /TRUST_PROXY_CIDRS/);
  });
}

test('compares the exact origin, not host suffixes or alternate ports', () => {
  const settings = readAuthSettings(environment);

  assert.equal(isAllowedOrigin(environment.APP_ORIGIN, settings), true);
  for (const origin of [undefined, 'null', 'http://localhost:5174', 'https://localhost:5173', 'http://localhost:5173.evil.example']) {
    assert.equal(isAllowedOrigin(origin, settings), false);
  }
});

test('CSRF bootstrap permits same-origin metadata but rejects cross-origin/site requests', () => {
  const settings = readAuthSettings(environment);

  assert.equal(isAllowedCsrfBootstrap(undefined, 'same-origin', settings), true);
  assert.equal(isAllowedCsrfBootstrap(undefined, undefined, settings), true);
  assert.equal(isAllowedCsrfBootstrap(environment.APP_ORIGIN, 'same-origin', settings), true);
  assert.equal(isAllowedCsrfBootstrap('http://attacker.example', 'same-origin', settings), false);
  assert.equal(isAllowedCsrfBootstrap(undefined, 'cross-site', settings), false);
  assert.equal(isAllowedCsrfBootstrap(undefined, 'same-site', settings), false);
});

test('generates independent CSRF tokens and safely rejects malformed/mismatched values', () => {
  const token = createCsrfToken();

  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(token, createCsrfToken());
  assert.equal(isValidCsrfToken(token, token), true);
  for (const value of [undefined, '', 'z'.repeat(64), 'é'.repeat(64), 'a'.repeat(63), createCsrfToken()]) {
    assert.equal(isValidCsrfToken(token, value), false);
    assert.equal(isValidCsrfToken(value, token), false);
  }
});

test('cookie deadline helper clamps remaining lifetime without extending the stored deadline', (context) => {
  let now = 1000000;
  context.mock.method(Date, 'now', () => now);
  const data = { cookie: new session.Cookie() };
  const deadline = now + PENDING_SESSION_MS;

  setSessionDeadline(data, deadline);
  assert.equal(data.cookie.expires?.getTime(), deadline);
  assert.equal(data.cookie.originalMaxAge, PENDING_SESSION_MS);
  now += 1000;
  setSessionDeadline(data, deadline);
  assert.equal(data.cookie.expires?.getTime(), deadline);
  assert.equal(data.cookie.originalMaxAge, PENDING_SESSION_MS - 1000);
  for (const value of [now, now - 1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => setSessionDeadline(data, value), /deadline/);
  }
});

async function authHttpFixture(context: TestContext, settings: AuthSettings = readAuthSettings(environment), configure?: (router: Router) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'monster-auth-http-'));
  const path = join(directory, 'test.sqlite');
  const database = openDatabase(path, 'test');
  let server: Server | undefined;

  context.after(async () => {
    try {
      if (server?.listening) {
        const currentServer = server;
        await new Promise<void>((resolve, reject) => {
          currentServer.close(error => {
            if (error) {
              reject(error);
              return;
            }
            resolve();
          });
        });
      }
    } finally {
      if (database.open) database.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  runMigrations(database);
  const router = createAuthRouter(database, settings, createSessionMiddleware(database, settings));
  configure?.(router);
  server = createServer(createApp(router, settings.trustProxy));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { database, server, path, baseUrl: `http://127.0.0.1:${address.port}` };
}

test('mounted auth sessions do not run for health or unrelated paths and do not initialize anonymous visitors', async (context) => {
  const { database, baseUrl } = await authHttpFixture(context);
  const prepare = context.mock.method(database, 'prepare');

  for (const path of ['/api/health', '/outside-auth', '/api/auth/not-implemented']) {
    const response = await fetch(baseUrl + path, { headers: { Connection: 'close' } });
    assert.equal(response.status, path === '/api/health' ? 200 : 404);
    assert.equal(response.headers.get('set-cookie'), null);
    if (path.startsWith('/api/auth/')) assert.equal(response.headers.get('cache-control'), 'no-store');
    if (path === '/api/health') assert.deepEqual(await response.json(), { status: 'ok' });
    else await response.json();
  }

  assert.equal(prepare.mock.callCount(), 0);
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
});

test('test-only session consumer uses the real Store and does not roll expiry or send cookies on reads', async (context) => {
  const { database, baseUrl } = await authHttpFixture(context, readAuthSettings(environment), router => {
    // These probe routes exist only in this test, never in the application router.
    router.post('/probe', (req, res, next) => {
      req.session.csrfToken = createCsrfToken();
      setSessionDeadline(req.session, Date.now() + PENDING_SESSION_MS);
      req.session.save(error => {
        if (error) return next(error);
        res.json({ ok: true });
      });
    });
    router.get('/probe', (req, res) => {
      res.json({ expiresAt: req.session.expiresAt ?? null });
    });
  });

  const created = await fetch(baseUrl + '/api/auth/probe', { method: 'POST', headers: { Connection: 'close' } });
  assert.equal(created.status, 200);
  await created.json();
  const cookie = created.headers.get('set-cookie');
  assert.ok(cookie);
  assert.match(cookie, /^mgf\.sid=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Path=\/api/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.doesNotMatch(cookie, /Domain=|Secure/i);
  const before = database.prepare('SELECT * FROM sessions').get();
  const cookies = cookie.split(';')[0];

  for (let round = 0; round < 2; round += 1) {
    const response = await fetch(baseUrl + '/api/auth/probe', { headers: { Cookie: cookies, Connection: 'close' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('set-cookie'), null);
    const body = await response.json();
    assert.ok(typeof body === 'object' && body !== null && 'expiresAt' in body);
    assert.equal(typeof body.expiresAt, 'number');
    assert.deepEqual(database.prepare('SELECT * FROM sessions').get(), before);
  }

  const health = await fetch(baseUrl + '/api/health', { headers: { Cookie: cookies, Connection: 'close' } });
  assert.equal(health.headers.get('set-cookie'), null);
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.deepEqual(database.prepare('SELECT * FROM sessions').get(), before);
});

test('production auth rejects plain HTTP and untrusted forwarded HTTPS while health remains public', async (context) => {
  const settings = readAuthSettings({ ...environment, NODE_ENV: 'production', APP_ORIGIN: 'https://game.example.invalid' });
  const { database, baseUrl } = await authHttpFixture(context, settings);
  const response = await fetch(baseUrl + '/api/auth/not-implemented', {
    headers: { 'X-Forwarded-Proto': 'https', Connection: 'close' },
  });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
  assert.deepEqual(await response.json(), { error: { code: 'HTTPS_REQUIRED', message: 'HTTPS is required for authentication.' } });
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
  const health = await fetch(baseUrl + '/api/health', { headers: { Connection: 'close' } });
  assert.equal(health.status, 200);
  await health.json();
});

test('an explicitly trusted local proxy enables production secure session cookies', async (context) => {
  const settings = readAuthSettings({
    ...environment, NODE_ENV: 'production', APP_ORIGIN: 'https://game.example.invalid', TRUST_PROXY_CIDRS: '127.0.0.1/32',
  });
  const { baseUrl } = await authHttpFixture(context, settings, router => {
    router.get('/probe', (req, res) => {
      req.session.csrfToken = createCsrfToken();
      setSessionDeadline(req.session, Date.now() + PENDING_SESSION_MS);
      res.json({ ok: true });
    });
  });
  const response = await fetch(baseUrl + '/api/auth/probe', {
    headers: { 'X-Forwarded-Proto': 'https', Connection: 'close' },
  });
  assert.equal(response.status, 200);
  await response.json();
  assert.match(response.headers.get('set-cookie') ?? '', /; Secure/i);
});

const probeUserId = '00000000-0000-4000-8000-000000000001';

// Infrastructure probes only: these do not verify Google or authorize a real user.
function sessionProbes(router: Router): void {
  router.post('/probe/:state', (req, res, next) => {
    req.session.csrfToken = createCsrfToken();
    if (req.params.state === 'pending') {
      req.session.pendingIdentity = { sub: 'probe-sub', email: 'probe@example.invalid' };
    }
    if (req.params.state === 'account') {
      req.session.userId = probeUserId;
    }
    const duration = req.params.state === 'account' ? ACCOUNT_SESSION_MS : PENDING_SESSION_MS;
    setSessionDeadline(req.session, Date.now() + duration);
    req.session.save(error => {
      if (error) {
        next(error);
        return;
      }
      res.json({ expiresAt: req.session.expiresAt });
    });
  });
  router.get('/probe', (req, res) => {
    res.json({
      expiresAt: req.session?.expiresAt ?? null,
      pendingIdentity: req.session?.pendingIdentity ?? null,
      userId: req.session?.userId ?? null,
    });
  });
  router.patch('/probe', (req, res, next) => {
    req.session.csrfToken = createCsrfToken();
    req.session.save(error => {
      if (error) {
        next(error);
        return;
      }
      res.json({ expiresAt: req.session.expiresAt });
    });
  });
}

async function createProbeSession(baseUrl: string, state = 'anonymous'): Promise<string> {
  const response = await fetch(baseUrl + '/api/auth/probe/' + state, {
    method: 'POST', headers: { Connection: 'close' }, signal: AbortSignal.timeout(3000),
  });
  assert.equal(response.status, 200);
  await response.json();
  const cookie = response.headers.get('set-cookie');
  assert.ok(cookie);
  return cookie.split(';')[0];
}

for (const state of ['anonymous', 'pending', 'account'] as const) {
  test(`HTTP ${state} session survives listener/DB restart and expires absolutely after reads and changes`, async (context) => {
    let now = Math.floor(Date.now() / 1000) * 1000;
    context.mock.method(Date, 'now', () => now);
    const settings = readAuthSettings(environment);
    const { database, server, path, baseUrl } = await authHttpFixture(context, settings, sessionProbes);
    const cookie = await createProbeSession(baseUrl, state);
    const deadline = now + (state === 'account' ? ACCOUNT_SESSION_MS : PENDING_SESSION_MS);
    const before = database.prepare('SELECT * FROM sessions').get();
    await registerShutdown(server, 3000, () => database.close())();

    const reopened = openDatabase(path, 'test');
    let restarted: Server | undefined;
    try {
      runMigrations(reopened);
      const router = createAuthRouter(reopened, settings, createSessionMiddleware(reopened, settings));
      sessionProbes(router);
      restarted = createServer(createApp(router));
      restarted.listen(0, '127.0.0.1');
      await once(restarted, 'listening');
      const address = restarted.address();
      assert.ok(address && typeof address !== 'string');
      const url = `http://127.0.0.1:${address.port}/api/auth/probe`;
      const headers = { Cookie: cookie, Connection: 'close' };
      now += 60000;
      const read = await fetch(url, { headers });
      assert.equal(read.status, 200);
      assert.equal(read.headers.get('set-cookie'), null);
      assert.equal(read.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await read.json(), {
        expiresAt: deadline,
        pendingIdentity: state === 'pending' ? { sub: 'probe-sub', email: 'probe@example.invalid' } : null,
        userId: state === 'account' ? probeUserId : null,
      });
      assert.deepEqual(reopened.prepare('SELECT * FROM sessions').get(), before);

      now += 60000;
      const changed = await fetch(url, { method: 'PATCH', headers });
      assert.equal(changed.status, 200);
      assert.deepEqual(await changed.json(), { expiresAt: deadline });
      assert.match(changed.headers.get('set-cookie') ?? '', new RegExp('Expires=' + new Date(deadline).toUTCString()));
      assert.equal(reopened.prepare('SELECT expires_at FROM sessions').pluck().get(), deadline);

      now = deadline;
      const expired = await fetch(url, { headers });
      assert.equal(expired.status, 200);
      assert.deepEqual(await expired.json(), { expiresAt: null, pendingIdentity: null, userId: null });
      assert.equal(expired.headers.get('set-cookie'), null);
      assert.equal(reopened.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
    } finally {
      if (restarted?.listening) {
        await registerShutdown(restarted, 3000, () => reopened.close())();
      } else if (reopened.open) {
        reopened.close();
      }
    }
  });
}

test('invalid signatures, unsigned and missing SIDs never restore or allocate session state', async (context) => {
  const { database, baseUrl } = await authHttpFixture(context, readAuthSettings(environment), sessionProbes);
  const cookie = await createProbeSession(baseUrl, 'account');
  const before = database.prepare('SELECT * FROM sessions').get();
  const rawValue = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
  const sid = rawValue.slice(2, rawValue.lastIndexOf('.'));
  for (const invalid of [cookie + 'tampered', 'mgf.sid=' + sid, 'mgf.sid=s%3Amissing.invalid', 'mgf.sid=%E0%A4%A']) {
    const response = await fetch(baseUrl + '/api/auth/probe', { headers: { Cookie: invalid, Connection: 'close' } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { expiresAt: null, pendingIdentity: null, userId: null });
    assert.equal(response.headers.get('set-cookie'), null);
    assert.deepEqual(database.prepare('SELECT * FROM sessions').get(), before);
  }

  database.prepare('DELETE FROM sessions').run();
  const missing = await fetch(baseUrl + '/api/auth/probe', { headers: { Cookie: cookie, Connection: 'close' } });
  assert.equal(missing.status, 200);
  assert.deepEqual(await missing.json(), { expiresAt: null, pendingIdentity: null, userId: null });
  assert.equal(missing.headers.get('set-cookie'), null);
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
});

for (const failure of ['corrupt', 'deadline-mismatch', 'read', 'write', 'destroy'] as const) {
  test(`HTTP session ${failure} failure is a safe no-store 500, not an anonymous success`, async (context) => {
    const { database, baseUrl } = await authHttpFixture(context, readAuthSettings(environment), router => {
      sessionProbes(router);
      router.delete('/probe', (req, res, next) => {
        req.session.destroy(error => {
          if (error) {
            next(error);
            return;
          }
          res.sendStatus(204);
        });
      });
    });
    const cookie = await createProbeSession(baseUrl, 'account');
    const before = database.prepare('SELECT * FROM sessions').get();
    const logs = context.mock.method(console, 'error', () => {});
    const originalPrepare = database.prepare;
    if (failure === 'corrupt') {
      database.prepare("UPDATE sessions SET data = '{}'").run();
    } else if (failure === 'deadline-mismatch') {
      database.prepare('UPDATE sessions SET expires_at = expires_at + 1000').run();
    } else {
      context.mock.method(database, 'prepare', function (sql: string) {
        const fails = (failure === 'read' && sql.startsWith('SELECT expires_at'))
          || (failure === 'write' && sql.startsWith('INSERT INTO sessions'))
          || (failure === 'destroy' && sql === 'DELETE FROM sessions WHERE sid = ?');
        if (fails) throw new Error('Private SQLite failure probe');
        return originalPrepare.call(database, sql);
      });
    }
    let method = 'GET';
    if (failure === 'write') method = 'PATCH';
    if (failure === 'destroy') method = 'DELETE';
    const response = await fetch(baseUrl + '/api/auth/probe', { method, headers: { Cookie: cookie, Connection: 'close' } });
    assert.equal(response.status, 500);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (failure === 'write') {
      // express-session may reissue the existing cookie after a modified session's failed save.
      // This is not a successful new session: identity/deadline in SQLite must remain unchanged.
      assert.equal(response.headers.get('set-cookie')?.split(';')[0], cookie);
    } else {
      assert.equal(response.headers.get('set-cookie'), null);
    }
    assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
    assert.deepEqual(logs.mock.calls.map(call => call.arguments), [['Unhandled request error.']]);
    assert.equal(database.open, true);
    if (failure === 'write' || failure === 'destroy') {
      assert.deepEqual(database.prepare('SELECT * FROM sessions').get(), before);
    }
  });
}

test('session expired between Store read and middleware is destroyed without identity or persistence', async (context) => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const { database, baseUrl } = await authHttpFixture(context, readAuthSettings(environment), sessionProbes);
  const cookie = await createProbeSession(baseUrl, 'account');
  const deadline = now + ACCOUNT_SESSION_MS;
  const originalGet = SQLiteSessionStore.prototype.get;
  context.mock.method(SQLiteSessionStore.prototype, 'get', function (this: InstanceType<typeof SQLiteSessionStore>, sid: string, callback: Parameters<typeof originalGet>[1]) {
    originalGet.call(this, sid, (error, data) => {
      now = deadline;
      callback(error, data);
    });
  });
  const response = await fetch(baseUrl + '/api/auth/probe', { headers: { Cookie: cookie, Connection: 'close' } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { expiresAt: null, pendingIdentity: null, userId: null });
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
});

test('a configured proxy range does not trust a peer outside that range', async (context) => {
  const settings = readAuthSettings({
    ...environment, NODE_ENV: 'production', APP_ORIGIN: 'https://game.example.invalid', TRUST_PROXY_CIDRS: '192.0.2.0/24',
  });
  const { baseUrl } = await authHttpFixture(context, settings);
  const response = await fetch(baseUrl + '/api/auth/probe', {
    headers: { 'X-Forwarded-Proto': 'https', Connection: 'close' },
  });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('set-cookie'), null);
  await response.json();
});

for (const mode of ['new', 'restored', 'regenerated'] as const) {
  test(`${mode} session cookie keeps its absolute deadline despite time spent in the handler`, async (context) => {
    let now = Math.floor(Date.now() / 1000) * 1000;
    context.mock.method(Date, 'now', () => now);
    const { database, baseUrl } = await authHttpFixture(context, readAuthSettings(environment), router => {
      sessionProbes(router);
      router.post('/slow-change', (req, res, next) => {
        function saveChangedSession(): void {
          if (mode !== 'restored') {
            setSessionDeadline(req.session, now + ACCOUNT_SESSION_MS);
          }
          now += 5000;
          req.session.csrfToken = createCsrfToken();
          req.session.save(error => {
            if (error) {
              next(error);
              return;
            }
            res.json({ ok: true });
          });
        }

        if (mode === 'regenerated') {
          req.session.regenerate(error => {
            if (error) {
              next(error);
              return;
            }
            saveChangedSession();
          });
        } else {
          saveChangedSession();
        }
      });
    });
    const cookie = await createProbeSession(baseUrl, 'account');
    const initialDeadline = now + ACCOUNT_SESSION_MS;
    now += 60000;
    const deadline = mode === 'restored' ? initialDeadline : now + ACCOUNT_SESSION_MS;
    const headers = { Connection: 'close', Cookie: mode === 'new' ? '' : cookie };
    const response = await fetch(baseUrl + '/api/auth/slow-change', {
      method: 'POST', headers,
    });
    assert.equal(response.status, 200);
    await response.json();
    assert.match(response.headers.get('set-cookie') ?? '', new RegExp('Expires=' + new Date(deadline).toUTCString()));
    const deadlines = database.prepare('SELECT expires_at FROM sessions ORDER BY expires_at').pluck().all();
    assert.deepEqual(deadlines, mode === 'new' ? [initialDeadline, deadline] : [deadline]);
  });
}

test('session expiring inside a handler cannot be saved as live state', async (context) => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const { database, baseUrl } = await authHttpFixture(context, readAuthSettings(environment), router => {
    sessionProbes(router);
    router.post('/late-save', (req, res, next) => {
      now += ACCOUNT_SESSION_MS;
      req.session.csrfToken = createCsrfToken();
      req.session.save(error => {
        if (error) {
          next(error);
          return;
        }
        res.json({ ok: true });
      });
    });
  });
  const cookie = await createProbeSession(baseUrl, 'account');
  context.mock.method(console, 'error', () => {});
  const response = await fetch(baseUrl + '/api/auth/late-save', {
    method: 'POST', headers: { Cookie: cookie, Connection: 'close' },
  });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  // The rejected save cannot revive state; response-time Store.touch removes the expired row.
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
  const read = await fetch(baseUrl + '/api/auth/probe', { headers: { Cookie: cookie, Connection: 'close' } });
  assert.deepEqual(await read.json(), { expiresAt: null, pendingIdentity: null, userId: null });
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
});

test('shutdown drains a pending session save before closing the borrowed database exactly once', { timeout: 5000 }, async (context) => {
  let finishRequest: (() => void) | undefined;
  let markEntered: (() => void) | undefined;
  const entered = new Promise<void>(resolve => {
    markEntered = resolve;
  });
  const { database, server, path, baseUrl } = await authHttpFixture(context, readAuthSettings(environment), router => {
    sessionProbes(router);
    router.post('/delayed-save', (req, res, next) => {
      finishRequest = () => {
        req.session.csrfToken = createCsrfToken();
        req.session.save(error => {
          if (error) {
            next(error);
            return;
          }
          res.json({ ok: true });
        });
      };
      assert.ok(markEntered);
      markEntered();
    });
  });
  const cookie = await createProbeSession(baseUrl, 'account');
  const before = database.prepare('SELECT data FROM sessions').pluck().get();
  const events: string[] = [];
  server.once('close', () => events.push('http'));
  const close = context.mock.fn(() => {
    events.push('database');
    database.close();
  });
  const shutdown = registerShutdown(server, 3000, close);
  try {
    const request = fetch(baseUrl + '/api/auth/delayed-save', {
      method: 'POST', headers: { Cookie: cookie, Connection: 'close' }, signal: AbortSignal.timeout(3000),
    });
    await entered;
    const stopping = shutdown();
    assert.equal(database.open, true);
    assert.equal(close.mock.callCount(), 0);
    assert.ok(finishRequest);
    finishRequest();
    finishRequest = undefined;
    const response = await request;
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    await stopping;
    assert.equal(shutdown(), stopping);
    assert.equal(database.open, false);
    assert.equal(close.mock.callCount(), 1);
    assert.deepEqual(events, ['http', 'database']);
    const reopened = openDatabase(path, 'test');
    try {
      assert.notEqual(reopened.prepare('SELECT data FROM sessions').pluck().get(), before);
      assert.equal(reopened.prepare('SELECT count(*) FROM sessions').pluck().get(), 1);
    } finally {
      reopened.close();
    }
  } finally {
    finishRequest?.();
    await shutdown();
  }
});
