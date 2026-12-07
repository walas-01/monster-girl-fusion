import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import session from 'express-session';
import type { SessionData } from 'express-session';
import { openDatabase } from '../src/database/database.ts';
import { runMigrations } from '../src/database/migrations.ts';
import { SQLiteSessionStore } from '../src/session-store.ts';
import { ACCOUNT_SESSION_MS, PENDING_SESSION_MS, createCsrfToken, setSessionDeadline } from '../src/auth.ts';
import type { AuthSessionData } from '../src/auth.ts';

const userId = '00000000-0000-4000-8000-000000000001';

function fixture(context: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'monster-sessions-'));
  const path = join(directory, 'test.sqlite');
  const database = openDatabase(path, 'test');
  context.after(() => {
    if (database.open) database.close();
    rmSync(directory, { recursive: true, force: true });
  });
  runMigrations(database);
  const store = new SQLiteSessionStore(database);

  return { database, store, path };
}

function sessionData(state: 'anonymous' | 'pending' | 'account' = 'anonymous'): AuthSessionData {
  const duration = state === 'account' ? ACCOUNT_SESSION_MS : PENDING_SESSION_MS;
  const data: AuthSessionData = {
    cookie: new session.Cookie(),
    csrfToken: createCsrfToken(),
    expiresAt: Date.now() + duration,
  };
  data.cookie.httpOnly = true;
  data.cookie.path = '/api';
  data.cookie.sameSite = 'lax';
  setSessionDeadline(data, data.expiresAt);
  if (state === 'pending') data.pendingIdentity = { sub: 'probe-google-sub', email: 'probe@example.invalid' };
  if (state === 'account') data.userId = userId;
  return data;
}

function read(store: SQLiteSessionStore, sid: string): SessionData | null {
  let found: SessionData | null = null;
  let calls = 0;
  store.get(sid, (error, data) => {
    calls += 1;
    assert.ifError(error);
    found = data ?? null;
  });
  assert.equal(calls, 1);
  return found;
}

function save(store: SQLiteSessionStore, sid: string, data: SessionData): void {
  let calls = 0;
  store.set(sid, data, (error) => {
    calls += 1;
    assert.ifError(error);
  });
  assert.equal(calls, 1);
}

test('requires the existing schema without creating tables or closing the borrowed connection', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'monster-session-owner-'));
  const database = openDatabase(join(directory, 'test.sqlite'), 'test');
  context.after(() => {
    if (database.open) database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  assert.throws(() => new SQLiteSessionStore(database), /no such table: sessions/);
  assert.equal(database.open, true);
  assert.deepEqual(database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all(), []);
});

for (const state of ['anonymous', 'pending', 'account'] as const) {
  test(`${state} sessions persist across a real connection close/reopen`, (context) => {
    const { database, store, path } = fixture(context);
    const data = sessionData(state);
    save(store, 'probe', data);
    assert.deepEqual(read(store, 'probe'), JSON.parse(JSON.stringify(data)));
    database.close();
    const reopened = openDatabase(path, 'test');
    try {
      const freshStore = new SQLiteSessionStore(reopened);
      assert.deepEqual(read(freshStore, 'probe'), JSON.parse(JSON.stringify(data)));
      assert.equal(reopened.prepare('SELECT expires_at FROM sessions').pluck().get(), data.expiresAt);
    } finally {
      reopened.close();
    }
  });
}

test('missing/destroyed sessions return null and destroy is idempotent without closing the owner connection', (context) => {
  const { database, store } = fixture(context);
  assert.equal(read(store, 'missing'), null);
  save(store, 'probe', sessionData());
  for (let attempt = 0; attempt < 2; attempt += 1) {
    store.destroy('probe', error => assert.ifError(error));
    assert.equal(read(store, 'probe'), null);
  }
  assert.equal(database.open, true);
});

for (const state of ['anonymous', 'pending', 'account'] as const) {
  test(`${state} expiry is absolute and touch cannot extend it or replace identity`, (context) => {
    let now = 1000000;
    context.mock.method(Date, 'now', () => now);
    const { database, store } = fixture(context);
    const data = sessionData(state);
    save(store, 'probe', data);
    const before = database.prepare('SELECT * FROM sessions').get();
    now += 1000;
    const changed = sessionData('account');
    store.touch('probe', changed, error => assert.ifError(error));
    assert.deepEqual(database.prepare('SELECT * FROM sessions').get(), before);
    now = data.expiresAt;
    assert.equal(read(store, 'probe'), null);
    assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
    store.touch('probe', changed, error => assert.ifError(error));
    assert.equal(read(store, 'probe'), null);
  });
}

test('cleans expired rows at initialization and on writes, but retains live sessions', (context) => {
  let now = 1000000;
  context.mock.method(Date, 'now', () => now);
  const { database, store } = fixture(context);
  save(store, 'old', sessionData());
  now += PENDING_SESSION_MS;
  const nextStore = new SQLiteSessionStore(database);
  assert.equal(read(nextStore, 'old'), null);
  save(nextStore, 'expires-next', sessionData());
  save(nextStore, 'long-lived', sessionData('account'));
  now += PENDING_SESSION_MS;
  save(nextStore, 'new', sessionData());
  assert.deepEqual(database.prepare('SELECT sid FROM sessions ORDER BY sid').all(), [{ sid: 'long-lived' }, { sid: 'new' }]);
});

test('expired data cannot be saved or revived', (context) => {
  const { database, store } = fixture(context);
  const data = sessionData();
  data.expiresAt = Date.now() - 1;
  store.set('expired', data, error => assert.ok(error instanceof Error));
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
});

for (const invalid of [
  {}, { cookie: {} }, { cookie: {}, csrfToken: 'invalid', expiresAt: 1 },
  { cookie: {}, csrfToken: 'a'.repeat(64), expiresAt: 1.5 },
  { cookie: {}, csrfToken: 'a'.repeat(64), expiresAt: 100000000000000, userId: 'bad-id' },
  { cookie: {}, csrfToken: 'a'.repeat(64), expiresAt: 100000000000000, pendingIdentity: {} },
  { cookie: {}, csrfToken: 'a'.repeat(64), expiresAt: 100000000000000, pendingIdentity: { sub: 'probe', email: 'a@b' }, userId },
]) {
  test(`rejects malformed session state ${JSON.stringify(invalid)}`, (context) => {
    const { database, store } = fixture(context);
    let calls = 0;
    store.set('invalid', invalid as SessionData, error => {
      calls += 1;
      assert.ok(error instanceof Error);
    });
    assert.equal(calls, 1);
    assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
  });
}

test('malformed persisted data and mismatched deadline fail closed', (context) => {
  const { database, store } = fixture(context);
  const data = sessionData();
  database.prepare('INSERT INTO sessions (sid, expires_at, data) VALUES (?, ?, ?)').run('malformed', data.expiresAt, '{}');
  database.prepare('INSERT INTO sessions (sid, expires_at, data) VALUES (?, ?, ?)').run('mismatched', data.expiresAt + 1000, JSON.stringify(data));
  for (const sid of ['malformed', 'mismatched']) {
    let calls = 0;
    store.get(sid, (error, found) => {
      calls += 1;
      assert.ok(error instanceof Error);
      assert.equal(found, undefined);
    });
    assert.equal(calls, 1);
  }
});

test('serialization failure calls back once and leaves an existing session unchanged', (context) => {
  const { database, store } = fixture(context);
  const data = sessionData();
  save(store, 'probe', data);
  const before = database.prepare('SELECT * FROM sessions').get();
  const cyclic = data as AuthSessionData & { loop?: unknown };
  cyclic.loop = cyclic;
  let calls = 0;
  store.set('probe', cyclic, error => {
    calls += 1;
    assert.ok(error instanceof TypeError);
  });
  assert.equal(calls, 1);
  assert.deepEqual(database.prepare('SELECT * FROM sessions').get(), before);
});

test('failed upsert rolls back expiry cleanup and preserves existing session data', (context) => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const { database, store } = fixture(context);
  save(store, 'expired', sessionData());
  save(store, 'existing', sessionData('account'));
  now += PENDING_SESSION_MS;
  const before = database.prepare('SELECT * FROM sessions ORDER BY sid').all();
  const originalPrepare = database.prepare;
  context.mock.method(database, 'prepare', function (sql: string) {
    if (sql.startsWith('INSERT INTO sessions')) {
      throw new Error('Injected upsert failure after cleanup');
    }
    return originalPrepare.call(database, sql);
  });
  let calls = 0;
  store.set('existing', sessionData('account'), error => {
    calls += 1;
    assert.ok(error instanceof Error);
  });
  assert.equal(calls, 1);
  assert.deepEqual(database.prepare('SELECT * FROM sessions ORDER BY sid').all(), before);
  assert.equal(database.open, true);
});

test('expired-row deletion failure reports an error once without returning expired identity', (context) => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const { database, store } = fixture(context);
  save(store, 'probe', sessionData('account'));
  now += ACCOUNT_SESSION_MS;
  const originalPrepare = database.prepare;
  context.mock.method(database, 'prepare', function (sql: string) {
    if (sql === 'DELETE FROM sessions WHERE sid = ?') {
      throw new Error('Injected expired-row deletion failure');
    }
    return originalPrepare.call(database, sql);
  });
  let calls = 0;
  store.get('probe', (error, data) => {
    calls += 1;
    assert.ok(error instanceof Error);
    assert.equal(data, undefined);
  });
  assert.equal(calls, 1);
  assert.equal(database.open, true);
});

for (const operation of ['get', 'set', 'destroy', 'touch'] as const) {
  test(`${operation} reports SQL errors exactly once`, (context) => {
    const { database, store } = fixture(context);
    const data = sessionData();
    database.close();
    let calls = 0;
    const callback = (error: unknown): void => {
      calls += 1;
      assert.ok(error instanceof Error);
    };
    if (operation === 'get') store.get('probe', callback);
    if (operation === 'set') store.set('probe', data, callback);
    if (operation === 'destroy') store.destroy('probe', callback);
    if (operation === 'touch') store.touch('probe', data, callback);
    assert.equal(calls, 1);
  });
}

for (const operation of ['get', 'set', 'destroy', 'touch'] as const) {
  for (const fails of [false, true]) {
    test(`${operation} never retries a throwing ${fails ? 'failure' : 'success'} callback`, (context) => {
      const { store, database } = fixture(context);
      const data = sessionData();
      save(store, 'probe', data);
      if (fails) database.close();
      let calls = 0;
      const callback = (): void => {
        calls += 1;
        throw new Error('Consumer callback probe');
      };
      assert.throws(() => {
        if (operation === 'get') store.get('probe', callback);
        if (operation === 'set') store.set('probe', data, callback);
        if (operation === 'destroy') store.destroy('probe', callback);
        if (operation === 'touch') store.touch('probe', data, callback);
      }, /Consumer callback probe/);
      assert.equal(calls, 1);
    });
  }
}
