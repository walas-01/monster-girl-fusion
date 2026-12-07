import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createApp } from '../src/app.ts';
import { createCsrfToken, readAuthSettings, setSessionDeadline } from '../src/auth.ts';
import { openDatabase } from '../src/database/database.ts';
import { runMigrations } from '../src/database/migrations.ts';
import { createAuthRouter } from '../src/routes/auth.ts';
import { createPlayerRouter } from '../src/routes/player.ts';
import { createMonsterRouter } from '../src/routes/monsters.ts';
import { createSessionMiddleware } from '../src/session-middleware.ts';

const firstId = '00000000-0000-4000-8000-000000000001';
const secondId = '00000000-0000-4000-8000-000000000002';

async function fixture(context: TestContext, production = false) {
  const directory = mkdtempSync(join(tmpdir(), 'monster-player-test-'));
  const database = openDatabase(join(directory, 'test.sqlite'), 'test');
  runMigrations(database);
  const settings = readAuthSettings({
    GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
    SESSION_SECRET: 's'.repeat(64),
    APP_ORIGIN: production ? 'https://game.example.com' : 'http://localhost:5173',
    NODE_ENV: production ? 'production' : 'test',
    TRUST_PROXY_CIDRS: production ? '127.0.0.1' : '',
  });
  const sharedSession = createSessionMiddleware(database, settings);
  const auth = createAuthRouter(database, settings, sharedSession);
  const player = createPlayerRouter(database, sharedSession);
  const monsters = createMonsterRouter(database, sharedSession);

  // Test-only session setup; the application exposes no such endpoint.
  auth.post('/test-session/:kind', (req, res, next) => {
    req.session.csrfToken = createCsrfToken();
    setSessionDeadline(req.session, Date.now() + 60000);
    if (req.params.kind === 'first') req.session.userId = firstId;
    if (req.params.kind === 'second') req.session.userId = secondId;
    if (req.params.kind === 'pending') req.session.pendingIdentity = { sub: 'test-sub', email: 'test@example.invalid' };
    req.session.save(error => {
      if (error) return next(error);
      res.json({ ok: true });
    });
  });

  const server = createServer(createApp(auth, settings.trustProxy, player, monsters));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const headers = production ? { 'X-Forwarded-Proto': 'https', Connection: 'close' } : { Connection: 'close' };

  async function request(path: string, cookie?: string) {
    return fetch(base + path, { headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) } });
  }
  async function sessionCookie(kind: string) {
    const response = await fetch(base + '/api/auth/test-session/' + kind, { method: 'POST', headers });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.ok(cookie);
    return cookie.split(';')[0];
  }
  function addUser(id: string, name: string, crystals: number, mushrooms: number, souls: number) {
    database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, name, `${name}@example.invalid`, name, crystals, mushrooms, souls, 1);
    database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL)').run(id);
  }
  return { database, base, request, sessionCookie, addUser };
}

test('summary returns real resources and counts only the session account monsters', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 0, 0, 0);
  f.addUser(secondId, 'Second', 17, 4, 9);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 1, 0, 0, 0, '/icon.png', 'Test', 'Prueba');
  const insert = f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insert.run('00000000-0000-4000-8000-000000000011', secondId, 'species', 1, 0, 0, 0, 0, 1);
  insert.run('00000000-0000-4000-8000-000000000012', secondId, 'species', 1, 0, 0, 0, 0, 1);
  const firstCookie = await f.sessionCookie('first');
  const secondCookie = await f.sessionCookie('second');
  const before = f.database.prepare('SELECT * FROM sessions ORDER BY sid').all();
  const first = await f.request('/api/player/summary?userId=' + secondId, firstCookie);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.equal(first.headers.get('set-cookie'), null);
  assert.deepEqual(await first.json(), { resources: { crystals: 0, mushrooms: 0, souls: 0 }, monsterCount: 0 });
  const second = await f.request('/api/player/summary', secondCookie);
  assert.deepEqual(await second.json(), { resources: { crystals: 17, mushrooms: 4, souls: 9 }, monsterCount: 2 });
  assert.deepEqual(f.database.prepare('SELECT * FROM sessions ORDER BY sid').all(), before);
  f.database.prepare('UPDATE users SET crystals = 19 WHERE id = ?').run(secondId);
  const refreshed = await f.request('/api/player/summary', secondCookie);
  assert.deepEqual(await refreshed.json(), { resources: { crystals: 19, mushrooms: 4, souls: 9 }, monsterCount: 2 });
});

test('anonymous, pending, expired and deleted accounts cannot reach the summary query', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 3, 4, 5);
  const pending = await f.sessionCookie('pending');
  const account = await f.sessionCookie('first');
  const prepare = context.mock.method(f.database, 'prepare');
  for (const cookie of [undefined, pending]) {
    const response = await f.request('/api/player/summary', cookie);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: { code: 'AUTHENTICATION_REQUIRED', message: 'An authenticated account is required.' } });
  }
  f.database.prepare('UPDATE sessions SET expires_at = 1').run();
  const expired = await f.request('/api/player/summary', account);
  assert.equal(expired.status, 401);
  const deletedCookie = await f.sessionCookie('first');
  f.database.prepare('DELETE FROM player_progress WHERE user_id = ?').run(firstId);
  f.database.prepare('DELETE FROM users WHERE id = ?').run(firstId);
  const deleted = await f.request('/api/player/summary', deletedCookie);
  assert.equal(deleted.status, 401);
  const summaryQueries = prepare.mock.calls.filter(call => String(call.arguments[0]).includes('AS monsterCount'));
  assert.equal(summaryQueries.length, 0);
});

test('missing account progress fails safely instead of returning zero', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 3, 4, 5);
  const cookie = await f.sessionCookie('first');
  f.database.prepare('DELETE FROM player_progress WHERE user_id = ?').run(firstId);
  const error = await f.request('/api/player/summary', cookie);
  assert.equal(error.status, 500);
  assert.deepEqual(await error.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  assert.equal(error.headers.get('cache-control'), 'no-store');
});

test('summary query failure returns a safe error', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 3, 4, 5);
  const cookie = await f.sessionCookie('first');
  const original = f.database.prepare.bind(f.database);
  context.mock.method(f.database, 'prepare', (sql: string) => {
    if (sql.includes('AS monsterCount')) throw new Error('private database failure');
    return original(sql);
  });
  const response = await f.request('/api/player/summary', cookie);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
});

test('logout invalidates the same session used by the player router', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 3, 4, 5);
  const cookie = await f.sessionCookie('first');
  const csrf = await f.request('/api/auth/csrf', cookie);
  const data = await csrf.json() as { csrfToken: string };
  const logout = await fetch(f.base + '/api/auth/logout', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': data.csrfToken, Connection: 'close' },
  });
  assert.equal(logout.status, 204);
  const response = await f.request('/api/player/summary', cookie);
  assert.equal(response.status, 401);
});

test('monster list returns only the authenticated account instances and their own stats', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 0, 0, 0);
  f.addUser(secondId, 'Second', 0, 0, 0);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 99, 0, 0, 0, '/icon.png', 'Test', 'Prueba');
  const insert = f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insert.run('00000000-0000-4000-8000-000000000011', firstId, 'species', 11, 2, 3, 4, 0, 1);
  insert.run('00000000-0000-4000-8000-000000000012', firstId, 'species', 12, 2, 3, 4, 0, 1);
  const first = await f.sessionCookie('first');
  const second = await f.sessionCookie('second');
  const response = await f.request('/api/player/monsters?userId=' + secondId, first);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { monsters: [
    { id: '00000000-0000-4000-8000-000000000011', speciesId: 'species', nameEn: 'Test', nameEs: 'Prueba', tier: 1, type: 'normal', imagePath: '/icon.png', maxHp: 11, atk: 2, spd: 3, aim: 4 },
    { id: '00000000-0000-4000-8000-000000000012', speciesId: 'species', nameEn: 'Test', nameEs: 'Prueba', tier: 1, type: 'normal', imagePath: '/icon.png', maxHp: 12, atk: 2, spd: 3, aim: 4 },
  ] });
  assert.deepEqual(await (await f.request('/api/player/monsters', second)).json(), { monsters: [] });
  assert.equal((await f.request('/api/player/monsters')).status, 401);
  assert.equal((await f.request('/api/player/monsters', await f.sessionCookie('pending'))).status, 401);
});

test('monster list reflects updated species data without changing instance stats', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 0, 0, 0);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 99, 10, 11, 12, '/old.png', 'Old', 'Anterior');
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('00000000-0000-4000-8000-000000000011', firstId, 'species', 11, 2, 3, 4, 0, 1);
  const cookie = await f.sessionCookie('first');
  f.database.prepare(`UPDATE monster_species SET name_en = ?, name_es = ?, type = ?, image_path = ?,
    base_hp = ?, base_atk = ?, base_spd = ?, base_aim = ? WHERE id = ?`)
    .run('New', 'Nuevo', 'fur', '/new.png', 150, 20, 21, 22, 'species');
  const response = await f.request('/api/player/monsters', cookie);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { monsters: [{
    id: '00000000-0000-4000-8000-000000000011', speciesId: 'species', nameEn: 'New', nameEs: 'Nuevo',
    tier: 1, type: 'fur', imagePath: '/new.png', maxHp: 11, atk: 2, spd: 3, aim: 4,
  }] });
});

test('expired sessions cannot access monster lists and query failures are safe', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 0, 0, 0);
  const expiredCookie = await f.sessionCookie('first');
  f.database.prepare('UPDATE sessions SET expires_at = 1').run();
  const expired = await f.request('/api/player/monsters', expiredCookie);
  assert.equal(expired.status, 401);
  assert.equal(expired.headers.get('cache-control'), 'no-store');

  const cookie = await f.sessionCookie('first');
  const original = f.database.prepare.bind(f.database);
  context.mock.method(f.database, 'prepare', (sql: string) => {
    if (sql.includes('monster_species.id AS speciesId')) throw new Error('private database failure');
    return original(sql);
  });
  const response = await f.request('/api/player/monsters', cookie);
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
});

test('monster details return all recipes, keep duplicate results and hide the other parent', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 0, 0, 0);
  const insertSpecies = f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const id of ['alpha', 'middle', 'zeta', 'result']) {
    insertSpecies.run(id, 1, 'normal', null, 99, 8, 9, 10, `/${id}.png`, id, `${id}-es`);
  }
  const monsterId = '00000000-0000-4000-8000-000000000011';
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(monsterId, firstId, 'middle', 42, 2, 3, 4, 0, 1);
  const insertRecipe = f.database.prepare('INSERT INTO monster_recipes VALUES (?, ?, ?)');
  insertRecipe.run('alpha', 'result', 'middle');
  insertRecipe.run('alpha', 'zeta', 'middle');
  insertRecipe.run('alpha', 'middle', 'result');
  insertRecipe.run('middle', 'zeta', 'result');
  const cookie = await f.sessionCookie('first');
  f.database.prepare('UPDATE monster_species SET name_en = ?, base_hp = ? WHERE id = ?').run('Updated', 175, 'middle');

  const response = await f.request(`/api/monsters/${monsterId}`, cookie);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const species = (id: string) => ({ nameEn: id, nameEs: `${id}-es`, tier: 1, type: 'normal', imagePath: `/${id}.png` });
  assert.deepEqual(await response.json(), {
    monster: { id: monsterId, speciesId: 'middle', nameEn: 'Updated', nameEs: 'middle-es', tier: 1, type: 'normal', imagePath: '/middle.png', maxHp: 42, atk: 2, spd: 3, aim: 4 },
    obtainedFrom: [
      { parent1: species('alpha'), parent2: species('result') },
      { parent1: species('alpha'), parent2: species('zeta') },
    ],
    canFuseInto: [{ result: species('result') }, { result: species('result') }],
  });

  f.database.prepare('DELETE FROM monster_recipes').run();
  const empty = await f.request(`/api/monsters/${monsterId}`, cookie);
  const data = await empty.json() as { obtainedFrom: unknown[]; canFuseInto: unknown[] };
  assert.deepEqual(data.obtainedFrom, []);
  assert.deepEqual(data.canFuseInto, []);
});

test('monster details protect owned instances and return safe errors without caching', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 0, 0, 0);
  f.addUser(secondId, 'Second', 0, 0, 0);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 10, 1, 1, 1, '/icon.png', 'Name', 'Nombre');
  const monsterId = '00000000-0000-4000-8000-000000000011';
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(monsterId, firstId, 'species', 10, 1, 1, 1, 0, 1);
  const path = `/api/monsters/${monsterId}`;
  const first = await f.sessionCookie('first');
  const second = await f.sessionCookie('second');
  const pending = await f.sessionCookie('pending');
  for (const cookie of [undefined, pending]) {
    const response = await f.request(path, cookie);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  const other = await f.request(path, second);
  const missing = await f.request('/api/monsters/does-not-exist', second);
  assert.equal(other.status, 404);
  assert.equal(missing.status, 404);
  assert.equal(other.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await other.json(), await missing.json());

  f.database.prepare('UPDATE sessions SET expires_at = 1').run();
  const expired = await f.request(path, first);
  assert.equal(expired.status, 401);
  assert.equal(expired.headers.get('cache-control'), 'no-store');
  const valid = await f.sessionCookie('first');
  const original = f.database.prepare.bind(f.database);
  context.mock.method(f.database, 'prepare', (sql: string) => {
    if (sql.includes('FROM monster_recipes AS recipes')) throw new Error('private database failure');
    return original(sql);
  });
  const failed = await f.request(path, valid);
  assert.equal(failed.status, 500);
  assert.equal(failed.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await failed.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
});

test('production summary requires HTTPS and accepts explicitly trusted proxy', async context => {
  const f = await fixture(context, true);
  f.addUser(firstId, 'First', 0, 0, 0);
  const cookie = await f.sessionCookie('first');
  const plain = await fetch(f.base + '/api/player/summary', { headers: { Cookie: cookie, Connection: 'close' } });
  assert.equal(plain.status, 403);
  const secure = await f.request('/api/player/summary', cookie);
  assert.equal(secure.status, 200);
});
