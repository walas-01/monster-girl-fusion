import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { Router } from 'express';
import { createApp } from '../src/app.ts';
import { createCsrfToken, readAuthSettings, setSessionDeadline } from '../src/auth.ts';
import { openDatabase } from '../src/database/database.ts';
import { runMigrations } from '../src/database/migrations.ts';
import { createAuthRouter } from '../src/routes/auth.ts';
import { createPlayerRouter } from '../src/routes/player.ts';
import { createMonsterRouter } from '../src/routes/monsters.ts';
import { createEggRouter } from '../src/routes/eggs.ts';
import { createExpeditionRouter } from '../src/routes/expeditions.ts';
import { createSessionMiddleware } from '../src/session-middleware.ts';
import { createMonster } from '../src/services/monsters.ts';
import { releaseMonster } from '../src/services/monsters.ts';
import { getMonsterResource } from '../src/game/monsters.ts';

const firstId = '00000000-0000-4000-8000-000000000001';
const secondId = '00000000-0000-4000-8000-000000000002';

function addExpeditionEggTypes(database: ReturnType<typeof openDatabase>) {
  const insert = database.prepare('INSERT INTO egg_types VALUES (?, ?, 1, 1, 1, 1, 1, 1)');
  for (let tier = 1; tier <= 4; tier++) insert.run(tier, `/eggs/${tier}.png`);
}

async function fixture(context: TestContext, production = false, onExpeditionResponse?: (database: ReturnType<typeof openDatabase>, body: unknown) => void) {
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
  const monsters = createMonsterRouter(database, sharedSession, settings);
  const eggs = createEggRouter(database, sharedSession, settings);
  const expeditions = createExpeditionRouter(database, sharedSession, settings);
  const expeditionTestRouter = Router();
  if (onExpeditionResponse) {
    expeditionTestRouter.use((req, res, next) => {
      res.json = (body: unknown) => {
        onExpeditionResponse(database, body);
        res.socket?.destroy();
        return res;
      };
      next();
    });
  }
  expeditionTestRouter.use(expeditions);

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

  const server = createServer(createApp(auth, settings.trustProxy, player, monsters, eggs, expeditionTestRouter));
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
    database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL, 3)').run(id);
  }
  return { database, base, request, sessionCookie, addUser };
}

async function expeditionFailureFixture(context: TestContext, onExpeditionResponse?: (database: ReturnType<typeof openDatabase>, body: unknown) => void) {
  const f = await fixture(context, false, onExpeditionResponse);
  addExpeditionEggTypes(f.database);
  f.addUser(firstId, 'First', 3, 4, 5);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 10, 1000, 100, 10, '/icon.png', 'Test', 'Prueba');
  const firstMonster = '00000000-0000-4000-8000-000000000011';
  const secondMonster = '00000000-0000-4000-8000-000000000012';
  const addMonster = f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  addMonster.run(firstMonster, firstId, 'species', 10, 1000, 100, 10, 0, 1);
  addMonster.run(secondMonster, firstId, 'species', 10, 1000, 100, 10, 0, 1);
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, 1, 0, 10)')
    .run('00000000-0000-4000-8000-000000000099', firstId);
  f.database.prepare('INSERT INTO enemy_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('enemy', 1, 'normal', null, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo');
  const cookie = await f.sessionCookie('first');
  const { csrfToken } = await (await f.request('/api/auth/csrf', cookie)).json() as { csrfToken: string };
  const send = () => fetch(`${f.base}/api/expeditions`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json', Connection: 'close' },
    body: JSON.stringify({ monsterIds: [firstMonster, secondMonster], difficulty: 1 }),
  });
  const snapshot = () => ['users', 'player_progress', 'monsters', 'eggs'].map((table) => f.database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  return { ...f, firstMonster, secondMonster, send, snapshot };
}

test('expedition HTTP simulation failure rolls back and returns a safe error', async context => {
  const f = await expeditionFailureFixture(context);
  const before = f.snapshot();
  let rolls = 0;
  context.mock.method(Math, 'random', () => {
    rolls++;
    if (rolls === 4) throw new Error('private simulation failure');
    return 0;
  });

  const response = await f.send();
  assert.equal(rolls, 4);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(f.snapshot(), before);
  assert.equal(f.database.inTransaction, false);
});

for (const action of ['ABORT', 'IGNORE']) {
  test(`expedition HTTP ${action} on the second fatigue write rolls back every participant`, async context => {
    const f = await expeditionFailureFixture(context);
    context.mock.method(Math, 'random', () => 0);
    const triggerAction = action === 'ABORT' ? "RAISE(ABORT, 'private storage failure')" : 'RAISE(IGNORE)';
    f.database.exec(`CREATE TRIGGER fail_second_expedition BEFORE UPDATE OF tired_until ON monsters
      WHEN OLD.id = '${f.secondMonster}' BEGIN SELECT ${triggerAction}; END`);
    const before = f.snapshot();

    const response = await f.send();
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(f.snapshot(), before);
    assert.equal(f.database.inTransaction, false);
  });
}

test('lost expedition response after commit leaves rewards and fatigue saved without replay', async context => {
  let observer: ReturnType<typeof openDatabase>;
  let responseCount = 0;
  let transactionOpen: boolean | undefined;
  let committedFatigue: unknown;
  let committedResources: unknown;
  let committedEggCount: unknown;
  let committedResult: unknown;
  const f = await expeditionFailureFixture(context, (database, body) => {
    responseCount++;
    transactionOpen = database.inTransaction;
    committedResult = body;
    committedFatigue = observer.prepare('SELECT id, tired_until AS tiredUntil FROM monsters ORDER BY id').all();
    committedResources = observer.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(firstId);
    committedEggCount = observer.prepare('SELECT count(*) FROM eggs WHERE user_id = ?').pluck().get(firstId);
  });
  const databasePath = (f.database.pragma('database_list') as Array<{ name: string; file: string }>).find((entry) => entry.name === 'main')?.file;
  assert.ok(databasePath);
  observer = openDatabase(databasePath, 'test');
  try {
    context.mock.method(Math, 'random', () => 0);
    const before = f.snapshot();
    await assert.rejects(f.send());

    assert.equal(responseCount, 1);
    assert.equal(transactionOpen, false);
    const result = committedResult as { outcome: string; fatigue: Array<{ monsterId: string; tiredUntil: number }>; rewards: { eggs: { received: number } } };
    assert.equal(result.outcome, 'completed');
    assert.deepEqual(committedFatigue, result.fatigue.map((entry) => ({ id: entry.monsterId, tiredUntil: entry.tiredUntil })));
    assert.equal(result.fatigue.length, 2);
    assert.equal(result.fatigue.every((entry) => entry.tiredUntil > Date.now()), true);
    assert.deepEqual(committedResources, { crystals: 3, mushrooms: 4, souls: 125 });
    assert.equal(committedEggCount, 4);
    const after = f.snapshot();
    assert.deepEqual(after[0], [{ ...(before[0][0] as Record<string, unknown>), souls: 125 }]);
    assert.deepEqual(after[1], before[1]);
    assert.equal(after[3].length, before[3].length + result.rewards.eggs.received);
    assert.equal(result.rewards.eggs.received, 3);
    assert.deepEqual(after[2], before[2].map((monster, index) => ({
      ...(monster as Record<string, unknown>), tired_until: result.fatigue[index].tiredUntil,
    })));
  } finally {
    observer.close();
  }
});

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

test('expedition endpoint requires protections and returns the combat log and fatigue', async context => {
  const f = await fixture(context);
  addExpeditionEggTypes(f.database);
  context.mock.method(Math, 'random', () => 0);
  f.addUser(firstId, 'First', 0, 0, 0);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 10, 1000, 100, 10, '/icon.png', 'Test', 'Prueba');
  const monsterId = '00000000-0000-4000-8000-000000000011';
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(monsterId, firstId, 'species', 10, 1000, 100, 10, 0, 1);
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, 1, 0, 10)')
    .run('00000000-0000-4000-8000-000000000099', firstId);
  const beforeUser = f.database.prepare('SELECT * FROM users WHERE id = ?').get(firstId) as Record<string, unknown>;
  const beforeProgress = f.database.prepare('SELECT * FROM player_progress WHERE user_id = ?').get(firstId);
  const beforeEggs = f.database.prepare('SELECT * FROM eggs').all();
  const beforeMonster = f.database.prepare('SELECT * FROM monsters WHERE id = ?').get(monsterId) as Record<string, unknown>;
  const cookie = await f.sessionCookie('first');
  const csrfResponse = await f.request('/api/auth/csrf', cookie);
  const { csrfToken } = await csrfResponse.json() as { csrfToken: string };
  const headers = {
    Cookie: cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': csrfToken,
    'Content-Type': 'application/json', Connection: 'close',
  };
  const body = JSON.stringify({ monsterIds: [monsterId], difficulty: 1 });
  const send = (requestHeaders: Record<string, string>, payload = body) => fetch(`${f.base}/api/expeditions`, {
    method: 'POST', headers: requestHeaders, body: payload,
  });

  assert.equal((await send({ ...headers, 'X-CSRF-Token': 'invalid' })).status, 403);
  assert.equal((await send({ ...headers, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await send({ ...headers, Cookie: '' })).status, 401);
  assert.equal((await send(headers, JSON.stringify({ monsterIds: [monsterId], difficulty: 1, userId: secondId }))).status, 400);
  const empty = await send(headers);
  assert.equal(empty.status, 422);
  assert.equal((await empty.json() as { error: { code: string } }).error.code, 'NO_ENEMIES');
  assert.equal(f.database.prepare('SELECT tired_until FROM monsters WHERE id = ?').pluck().get(monsterId), 0);

  f.database.prepare('INSERT INTO enemy_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('enemy', 1, 'normal', null, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo');
  const response = await send(headers);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json() as {
    victory: boolean; difficulty: number; stagesReached: number;
    stages: Array<{ events: unknown[] }>; fatigue: Array<{ monsterId: string; tiredUntil: number }>;
    rewards: { resources: { crystals: number; mushrooms: number; souls: number }; eggs: { tier: number; obtained: number; received: number; lost: number } };
  };
  assert.equal(result.victory, true);
  assert.equal(result.difficulty, 1);
  assert.equal(result.stagesReached, 30);
  assert.equal(result.stages.length, 30);
  assert.ok(result.stages[0].events.length > 0);
  assert.equal(result.fatigue[0].monsterId, monsterId);
  assert.equal(f.database.prepare('SELECT tired_until FROM monsters WHERE id = ?').pluck().get(monsterId), result.fatigue[0].tiredUntil);
  assert.deepEqual(f.database.prepare('SELECT * FROM monsters WHERE id = ?').get(monsterId), { ...beforeMonster, tired_until: result.fatigue[0].tiredUntil });
  assert.deepEqual(result.rewards, { resources: { crystals: 0, mushrooms: 0, souls: 60 }, eggs: { tier: 1, obtained: 10, received: 3, lost: 7 } });
  assert.deepEqual(f.database.prepare('SELECT * FROM users WHERE id = ?').get(firstId), { ...beforeUser, souls: 60 });
  assert.deepEqual(f.database.prepare('SELECT * FROM player_progress WHERE user_id = ?').get(firstId), beforeProgress);
  assert.equal(f.database.prepare('SELECT count(*) FROM eggs').pluck().get(), beforeEggs.length + 3);
});

test('expedition HTTP rejects invalid requests safely without changing player data', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 3, 4, 5);
  f.addUser(secondId, 'Second', 0, 0, 0);
  f.database.prepare('UPDATE player_progress SET max_party_size = 1 WHERE user_id = ?').run(firstId);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 10, 1, 1, 1, '/icon.png', 'Test', 'Prueba');
  const owned = '00000000-0000-4000-8000-000000000011';
  const another = '00000000-0000-4000-8000-000000000012';
  const foreign = '00000000-0000-4000-8000-000000000013';
  const insert = f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insert.run(owned, firstId, 'species', 10, 1, 1, 1, 0, 1);
  insert.run(another, firstId, 'species', 10, 1, 1, 1, 0, 1);
  insert.run(foreign, secondId, 'species', 10, 1, 1, 1, 0, 1);
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, 1, 0, 10)')
    .run('00000000-0000-4000-8000-000000000099', firstId);
  const snapshot = () => ['users', 'player_progress', 'monsters', 'eggs'].map((table) => f.database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  const before = snapshot();
  const cookie = await f.sessionCookie('first');
  const pendingCookie = await f.sessionCookie('pending');
  const { csrfToken } = await (await f.request('/api/auth/csrf', cookie)).json() as { csrfToken: string };
  const pendingCsrf = await (await f.request('/api/auth/csrf', pendingCookie)).json() as { csrfToken: string };
  const headers = { Cookie: cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json', Connection: 'close' };
  const send = (body: string, customHeaders: Record<string, string> = headers) => fetch(`${f.base}/api/expeditions`, { method: 'POST', headers: customHeaders, body });
  const valid = JSON.stringify({ monsterIds: [owned], difficulty: 1 });
  const cases: Array<{ body: string; status: number; code: string; headers?: Record<string, string> }> = [
    { body: '{', status: 400, code: 'INVALID_JSON' },
    { body: JSON.stringify({ monsterIds: [], difficulty: 1 }), status: 400, code: 'INVALID_INPUT' },
    { body: JSON.stringify({ monsterIds: [owned, owned], difficulty: 1 }), status: 400, code: 'INVALID_INPUT' },
    { body: JSON.stringify({ monsterIds: ['invalid'], difficulty: 1 }), status: 400, code: 'INVALID_INPUT' },
    { body: JSON.stringify({ monsterIds: [owned], difficulty: 5 }), status: 400, code: 'INVALID_INPUT' },
    { body: JSON.stringify({ monsterIds: [owned] }), status: 400, code: 'INVALID_INPUT' },
    { body: JSON.stringify({ monsterIds: [owned], difficulty: 1, userId: firstId }), status: 400, code: 'INVALID_INPUT' },
    { body: JSON.stringify({ monsterIds: [owned, another], difficulty: 1 }), status: 409, code: 'PARTY_SIZE_EXCEEDED' },
    { body: JSON.stringify({ monsterIds: [owned], difficulty: 2 }), status: 409, code: 'DIFFICULTY_LOCKED' },
    { body: JSON.stringify({ monsterIds: [foreign], difficulty: 1 }), status: 409, code: 'MONSTER_UNAVAILABLE' },
    { body: JSON.stringify({ monsterIds: ['00000000-0000-4000-8000-000000000014'], difficulty: 1 }), status: 409, code: 'MONSTER_UNAVAILABLE' },
    { body: valid, status: 422, code: 'NO_ENEMIES' },
    { body: valid, status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', headers: { ...headers, 'Content-Type': 'text/plain' } },
    { body: valid, status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', headers: { ...headers, 'Content-Type': 'application/json; charset=iso-8859-1' } },
    { body: JSON.stringify({ monsterIds: [owned], difficulty: 1, padding: 'x'.repeat(17000) }), status: 413, code: 'BODY_TOO_LARGE' },
    { body: valid, status: 403, code: 'ORIGIN_REJECTED', headers: { ...headers, Origin: 'https://evil.example' } },
    { body: valid, status: 403, code: 'INVALID_CSRF_TOKEN', headers: { ...headers, 'X-CSRF-Token': 'invalid' } },
    { body: valid, status: 401, code: 'AUTHENTICATION_REQUIRED', headers: { ...headers, Cookie: pendingCookie, 'X-CSRF-Token': pendingCsrf.csrfToken } },
  ];
  for (const item of cases) {
    const response = await send(item.body, item.headers ?? headers);
    assert.equal(response.status, item.status, item.code);
    assert.equal((await response.json() as { error: { code: string } }).error.code, item.code);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(snapshot(), before);
  }
  f.database.prepare('UPDATE monsters SET tired_until = ? WHERE id = ?').run(Date.now() + 60000, owned);
  const tiredBefore = snapshot();
  const tired = await send(valid);
  assert.equal(tired.status, 409);
  assert.equal((await tired.json() as { error: { code: string } }).error.code, 'MONSTER_UNAVAILABLE');
  assert.deepEqual(snapshot(), tiredBefore);
  f.database.prepare('UPDATE sessions SET expires_at = 1').run();
  const expired = await send(valid);
  assert.equal(expired.status, 401);
  assert.equal((await expired.json() as { error: { code: string } }).error.code, 'SESSION_EXPIRED');
  assert.deepEqual(snapshot(), tiredBefore);
});

test('expedition HTTP enforces production HTTPS and accepts the configured proxy', async context => {
  const f = await fixture(context, true);
  addExpeditionEggTypes(f.database);
  context.mock.method(Math, 'random', () => 0);
  f.addUser(firstId, 'First', 0, 0, 0);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 10, 1000, 100, 10, '/icon.png', 'Test', 'Prueba');
  const monsterId = '00000000-0000-4000-8000-000000000011';
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(monsterId, firstId, 'species', 10, 1000, 100, 10, 0, 1);
  f.database.prepare('INSERT INTO enemy_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('enemy', 1, 'normal', null, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo');
  const cookie = await f.sessionCookie('first');
  const { csrfToken } = await (await f.request('/api/auth/csrf', cookie)).json() as { csrfToken: string };
  const headers = { Cookie: cookie, Origin: 'https://game.example.com', 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json', Connection: 'close' };
  const body = JSON.stringify({ monsterIds: [monsterId], difficulty: 1 });
  const insecure = await fetch(`${f.base}/api/expeditions`, { method: 'POST', headers, body });
  assert.equal(insecure.status, 403);
  assert.equal((await insecure.json() as { error: { code: string } }).error.code, 'HTTPS_REQUIRED');
  assert.equal(f.database.prepare('SELECT tired_until FROM monsters WHERE id = ?').pluck().get(monsterId), 0);
  const secure = await fetch(`${f.base}/api/expeditions`, { method: 'POST', headers: { ...headers, 'X-Forwarded-Proto': 'https' }, body });
  assert.equal(secure.status, 200);
});

test('expedition HTTP hides unexpected storage errors without changing fatigue', async context => {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 0, 0, 0);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 10, 1, 1, 1, '/icon.png', 'Test', 'Prueba');
  const monsterId = '00000000-0000-4000-8000-000000000011';
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(monsterId, firstId, 'species', 10, 1, 1, 1, 0, 1);
  const cookie = await f.sessionCookie('first');
  const { csrfToken } = await (await f.request('/api/auth/csrf', cookie)).json() as { csrfToken: string };
  const before = f.database.prepare('SELECT * FROM monsters').all();
  const prepare = f.database.prepare.bind(f.database);
  context.mock.method(f.database, 'prepare', (sql: string) => {
    if (sql.includes('FROM enemy_species')) throw new Error('private storage failure');
    return prepare(sql);
  });
  const response = await fetch(`${f.base}/api/expeditions`, {
    method: 'POST', headers: { Cookie: cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json', Connection: 'close' },
    body: JSON.stringify({ monsterIds: [monsterId], difficulty: 1 }),
  });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(f.database.prepare('SELECT * FROM monsters').all(), before);
  assert.equal(f.database.inTransaction, false);
});

test('expedition HTTP defeat and technical cutoff preserve unrelated data', async context => {
  const f = await fixture(context);
  context.mock.method(Math, 'random', () => 0);
  f.addUser(firstId, 'First', 3, 4, 5);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 10, 0, 1, 0, '/icon.png', 'Test', 'Prueba');
  const monsterId = '00000000-0000-4000-8000-000000000011';
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(monsterId, firstId, 'species', 10, 0, 1, 0, 0, 1);
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, 1, 0, 10)')
    .run('00000000-0000-4000-8000-000000000099', firstId);
  f.database.prepare('INSERT INTO enemy_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('enemy', 1, 'normal', null, 10, 0, 100, 10, '/enemy.png', 'Enemy', 'Enemigo');
  const cookie = await f.sessionCookie('first');
  const { csrfToken } = await (await f.request('/api/auth/csrf', cookie)).json() as { csrfToken: string };
  const send = () => fetch(`${f.base}/api/expeditions`, {
    method: 'POST', headers: { Cookie: cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json', Connection: 'close' },
    body: JSON.stringify({ monsterIds: [monsterId], difficulty: 1 }),
  });
  const snapshot = () => ['users', 'player_progress', 'monsters', 'eggs'].map((table) => f.database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  const before = snapshot();
  const cutoff = await send();
  assert.equal(cutoff.status, 500);
  assert.deepEqual(await cutoff.json(), { error: { code: 'EXPEDITION_ROUND_LIMIT', message: 'The expedition exceeded the round limit.' } });
  assert.deepEqual(snapshot(), before);

  f.database.prepare('UPDATE enemy_species SET base_atk = 1000').run();
  const defeated = await send();
  assert.equal(defeated.status, 200);
  const result = await defeated.json() as { victory: boolean; fatigue: Array<{ tiredUntil: number }>; stages: unknown[] };
  assert.equal(result.victory, false);
  assert.equal(result.stages.length, 1);
  const after = snapshot();
  assert.deepEqual(after[0], [{ ...(before[0][0] as Record<string, unknown>), souls: 7 }]);
  assert.deepEqual(after[1], before[1]);
  assert.deepEqual(after[3], before[3]);
  assert.deepEqual(after[2], [{ ...(before[2][0] as Record<string, unknown>), tired_until: result.fatigue[0].tiredUntil }]);
});

test('simultaneous expedition HTTP requests complete at most once for the same monster', async context => {
  const f = await fixture(context);
  addExpeditionEggTypes(f.database);
  context.mock.method(Math, 'random', () => 0);
  f.addUser(firstId, 'First', 0, 0, 0);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 10, 1000, 100, 10, '/icon.png', 'Test', 'Prueba');
  const monsterId = '00000000-0000-4000-8000-000000000011';
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(monsterId, firstId, 'species', 10, 1000, 100, 10, 0, 1);
  f.database.prepare('INSERT INTO enemy_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('enemy', 1, 'normal', null, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo');
  const cookie = await f.sessionCookie('first');
  const { csrfToken } = await (await f.request('/api/auth/csrf', cookie)).json() as { csrfToken: string };
  const options = {
    method: 'POST', headers: { Cookie: cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json', Connection: 'close' },
    body: JSON.stringify({ monsterIds: [monsterId], difficulty: 1 }),
  };
  const responses = await Promise.all([fetch(`${f.base}/api/expeditions`, options), fetch(`${f.base}/api/expeditions`, options)]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  const successful = responses.find((response) => response.status === 200)!;
  const rejected = responses.find((response) => response.status === 409)!;
  const result = await successful.json() as { fatigue: Array<{ tiredUntil: number }> };
  assert.equal((await rejected.json() as { error: { code: string } }).error.code, 'MONSTER_UNAVAILABLE');
  assert.equal(f.database.prepare('SELECT tired_until FROM monsters WHERE id = ?').pluck().get(monsterId), result.fatigue[0].tiredUntil);
});

test('server responds after a controlled near-limit expedition', { timeout: 15000 }, async context => {
  const f = await fixture(context);
  addExpeditionEggTypes(f.database);
  f.addUser(firstId, 'First', 0, 0, 0);
  f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('species', 1, 'normal', null, 10, 100, 100, 0, '/icon.png', 'Test', 'Prueba');
  const monsterIds = [
    '00000000-0000-4000-8000-000000000011',
    '00000000-0000-4000-8000-000000000012',
    '00000000-0000-4000-8000-000000000013',
  ];
  const addMonster = f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const id of monsterIds) addMonster.run(id, firstId, 'species', 10, 100, 100, 0, 0, 1);
  f.database.prepare('INSERT INTO enemy_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('enemy', 1, 'normal', null, 1, 0, 0, 0, '/enemy.png', 'Enemy', 'Enemigo');
  const cookie = await f.sessionCookie('first');
  const { csrfToken } = await (await f.request('/api/auth/csrf', cookie)).json() as { csrfToken: string };
  const rolls: number[] = [];
  for (let stage = 1; stage <= 30; stage++) {
    const enemies = Math.min(3, Math.ceil(stage / 2));
    for (let position = 0; position < enemies; position++) rolls.push(0);
    for (let round = 1; round < 50; round++) {
      for (let position = 0; position < 3; position++) {
        if (enemies > 1) rolls.push(0);
        rolls.push(0.99);
      }
      for (let position = 0; position < enemies; position++) rolls.push(0, 0.99);
    }
    for (let remaining = enemies; remaining > 0; remaining--) {
      if (remaining > 1) rolls.push(0);
      rolls.push(0);
    }
  }
  let index = 0;
  context.mock.method(Math, 'random', () => {
    if (index >= rolls.length) throw new Error('Unexpected random draw.');
    return rolls[index++];
  });
  const startedAt = performance.now();
  const response = await fetch(`${f.base}/api/expeditions`, {
    method: 'POST', headers: { Cookie: cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json', Connection: 'close' },
    body: JSON.stringify({ monsterIds, difficulty: 1 }),
  });
  const body = await response.text();
  const elapsedMs = performance.now() - startedAt;
  assert.equal(response.status, 200);
  const result = JSON.parse(body) as { victory: boolean; stages: Array<{ events: Array<{ type: string }> }> };
  assert.equal(result.victory, true);
  assert.equal(result.stages.length, 30);
  assert.equal(result.stages.every((stage) => stage.events.filter((event) => event.type === 'round_start').length === 50), true);
  assert.equal(index, rolls.length);
  const health = await f.request('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  context.diagnostic(`Controlled HTTP 30-stage/50-round request: ${elapsedMs.toFixed(1)} ms; JSON ${Buffer.byteLength(body)} bytes; health OK afterwards.`);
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

const fusionFirst = '00000000-0000-4000-8000-000000000011';
const fusionSecond = '00000000-0000-4000-8000-000000000012';
const fusionExtra = '00000000-0000-4000-8000-000000000013';

async function fusionFixture(context: TestContext) {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 3, 4, 5);
  f.addUser(secondId, 'Second', 0, 0, 0);
  const insertSpecies = f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const id of ['alpha', 'beta', 'result']) {
    insertSpecies.run(id, 1, 'normal', null, 40, 10, 5, 0, `/${id}.png`, id, `${id}-es`);
  }
  const insertMonster = f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insertMonster.run(fusionFirst, firstId, 'alpha', 41, 2, 3, 4, Date.now() + 600000, 1);
  insertMonster.run(fusionSecond, firstId, 'beta', 42, 2, 3, 4, 0, 1);
  insertMonster.run(fusionExtra, secondId, 'beta', 43, 2, 3, 4, 0, 1);
  f.database.prepare('INSERT INTO monster_recipes VALUES (?, ?, ?)').run('alpha', 'beta', 'result');
  const cookie = await f.sessionCookie('first');
  const csrfResponse = await f.request('/api/auth/csrf', cookie);
  const { csrfToken } = await csrfResponse.json() as { csrfToken: string };
  async function fuse(body: unknown, options: { cookie?: string; origin?: string; csrf?: string; raw?: string; contentType?: string } = {}) {
    return fetch(f.base + '/api/monsters/fusions', {
      method: 'POST',
      headers: {
        Cookie: options.cookie ?? cookie,
        Origin: options.origin ?? 'http://localhost:5173',
        'X-CSRF-Token': options.csrf ?? csrfToken,
        'Content-Type': options.contentType ?? 'application/json',
        Connection: 'close',
      },
      body: options.raw ?? JSON.stringify(body),
    });
  }
  return { ...f, cookie, csrfToken, fuse };
}

test('monster resource mapping covers all approved types and rejects unknown identifiers', () => {
  for (const type of ['feather', 'feathers', 'scales', 'synthetic']) assert.equal(getMonsterResource(type), 'crystals');
  for (const type of ['slime', 'quills']) assert.equal(getMonsterResource(type), 'mushrooms');
  for (const type of ['normal', 'fur']) assert.equal(getMonsterResource(type), 'souls');
  for (const type of ['unknown', 'wings', '__proto__', '']) assert.equal(getMonsterResource(type), undefined);
});

test('release applies each type, tier and controlled random boundary, including a tired last monster', async context => {
  const f = await fusionFixture(context);
  f.database.prepare('DELETE FROM monsters WHERE id = ?').run(fusionSecond);
  const insert = f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, 40, 10, 5, 0, ?, 1)');
  let random = 0;
  context.mock.method(Math, 'random', () => random);
  const cases: [string, string, number, number, number][] = [
    ['normal', 'souls', 1, 0, 3], ['fur', 'souls', 2, 0.5, 10],
    ['feather', 'crystals', 6, 0.999999, 32], ['feathers', 'crystals', 2, 0.5, 10],
    ['scales', 'crystals', 2, 0.5, 10], ['synthetic', 'crystals', 2, 0.5, 10],
    ['slime', 'mushrooms', 2, 0.5, 10], ['quills', 'mushrooms', 2, 0.5, 10],
  ];
  for (const [type, resource, tier, roll, amount] of cases) {
    f.database.prepare('UPDATE monster_species SET type = ?, tier = ? WHERE id = ?').run(type, tier, 'alpha');
    f.database.prepare('UPDATE users SET crystals = 3, mushrooms = 4, souls = 5 WHERE id = ?').run(firstId);
    random = roll;
    assert.deepEqual(releaseMonster(f.database, firstId, fusionFirst), { outcome: 'success', resource, amount });
    const balances = f.database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(firstId) as Record<string, number>;
    assert.equal(balances[resource], ({ crystals: 3, mushrooms: 4, souls: 5 } as Record<string, number>)[resource] + amount);
    assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE user_id = ?').pluck().get(firstId), 0);
    insert.run(fusionFirst, firstId, 'alpha', Date.now() + 60000);
  }
});

test('release HTTP checks authentication, origin, CSRF, IDs, ownership and unknown types', async context => {
  const f = await fusionFixture(context);
  async function request(id: string, cookie = f.cookie, origin = 'http://localhost:5173', csrf = f.csrfToken) {
    return fetch(`${f.base}/api/monsters/${id}/release`, { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'X-CSRF-Token': csrf, Connection: 'close' } });
  }
  for (const [cookie, origin, csrf, status] of [['', 'http://localhost:5173', f.csrfToken, 401], [f.cookie, '', f.csrfToken, 403], [f.cookie, 'https://evil.example', f.csrfToken, 403], [f.cookie, 'http://localhost:5173', '', 403], [f.cookie, 'http://localhost:5173', 'bad', 403]] as [string, string, string, number][]) {
    const response = await request(fusionFirst, cookie, origin, csrf);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  const invalid = await request('invalid');
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json() as { error: { code: string } }).error.code, 'INVALID_INPUT');
  const foreign = await request(fusionExtra);
  const absent = await request('00000000-0000-4000-8000-000000000099');
  assert.equal(foreign.status, 404);
  assert.deepEqual(await foreign.json(), await absent.json());
  f.database.prepare("UPDATE monster_species SET type = 'unknown' WHERE id = 'alpha'").run();
  const unknown = await request(fusionFirst);
  assert.equal(unknown.status, 503);
  assert.equal((await unknown.json() as { error: { code: string } }).error.code, 'TYPE_RESOURCE_UNAVAILABLE');
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE id = ?').pluck().get(fusionFirst), 1);
  assert.deepEqual(f.database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(firstId), { crystals: 3, mushrooms: 4, souls: 5 });
});

test('release HTTP awards exactly once under concurrent requests', async context => {
  const f = await fusionFixture(context);
  const options = { method: 'POST', headers: { Cookie: f.cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': f.csrfToken, Connection: 'close' } };
  const responses = await Promise.all([fetch(`${f.base}/api/monsters/${fusionFirst}/release`, options), fetch(`${f.base}/api/monsters/${fusionFirst}/release`, options)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 404]);
  for (const response of responses) assert.equal(response.headers.get('cache-control'), 'no-store');
  const success = responses.find(response => response.status === 200);
  assert.ok(success);
  const reward = await success.json() as { resource: string; amount: number };
  assert.equal(reward.resource, 'souls');
  assert.ok([3, 4, 5, 6, 7].includes(reward.amount));
  assert.deepEqual(f.database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(firstId), { crystals: 3, mushrooms: 4, souls: 5 + reward.amount });
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE id = ?').pluck().get(fusionFirst), 0);
});

test('release rejects pending and expired sessions and returns safe errors for storage failures', async context => {
  const f = await fusionFixture(context);
  const pending = await f.sessionCookie('pending');
  const token = await (await f.request('/api/auth/csrf', pending)).json() as { csrfToken: string };
  const send = (cookie: string, csrf: string) => fetch(`${f.base}/api/monsters/${fusionFirst}/release`, {
    method: 'POST', headers: { Cookie: cookie, Origin: 'http://localhost:5173', 'X-CSRF-Token': csrf, Connection: 'close' },
  });
  assert.equal((await send(pending, token.csrfToken)).status, 401);
  f.database.exec("CREATE TRIGGER fail_release_reward BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'private failure'); END");
  const failure = await send(f.cookie, f.csrfToken);
  assert.equal(failure.status, 500);
  assert.equal(failure.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await failure.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE id = ?').pluck().get(fusionFirst), 1);
  assert.deepEqual(f.database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(firstId), { crystals: 3, mushrooms: 4, souls: 5 });
  f.database.prepare('UPDATE sessions SET expires_at = 1').run();
  assert.equal((await send(f.cookie, f.csrfToken)).status, 401);
});

test('release rolls back ignored deletes, failed updates and excessive balances', async context => {
  const f = await fusionFixture(context);
  context.mock.method(Math, 'random', () => 0.5);
  const check = () => {
    assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE id = ?').pluck().get(fusionFirst), 1);
  };
  f.database.prepare('UPDATE users SET souls = ? WHERE id = ?').run(Number.MAX_SAFE_INTEGER, firstId);
  assert.throws(() => releaseMonster(f.database, firstId, fusionFirst), /resources/);
  check();
  f.database.prepare('UPDATE users SET souls = 5 WHERE id = ?').run(firstId);
  f.database.exec('CREATE TRIGGER ignore_release BEFORE DELETE ON monsters BEGIN SELECT RAISE(IGNORE); END');
  assert.throws(() => releaseMonster(f.database, firstId, fusionFirst), /release failed/);
  check();
  f.database.exec('DROP TRIGGER ignore_release');
  f.database.exec('CREATE TRIGGER ignore_reward BEFORE UPDATE ON users BEGIN SELECT RAISE(IGNORE); END');
  assert.throws(() => releaseMonster(f.database, firstId, fusionFirst), /resource update failed/);
  check();
  assert.deepEqual(f.database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(firstId), { crystals: 3, mushrooms: 4, souls: 5 });
});

test('new monster stats use independent uniform integer intervals including small bases and AIM zero', async context => {
  const f = await fusionFixture(context);
  f.database.prepare('UPDATE monster_species SET base_hp = 10, base_atk = 20, base_spd = 3, base_aim = 3 WHERE id = ?').run('result');
  const before = f.database.prepare('SELECT * FROM monsters WHERE id = ?').get(fusionFirst);
  let randomValues: number[] = [];
  context.mock.method(Math, 'random', () => {
    const value = randomValues.shift();
    assert.notEqual(value, undefined);
    return value;
  });
  for (let index = 0; index < 3; index++) {
    randomValues = [(index + 0.5) / 3, index === 0 ? 0 : 0.999999, 0.999999, (index + 0.5) / 3];
    const monster = createMonster(f.database, firstId, 'result');
    assert.equal(monster.maxHp, 9 + index);
    assert.equal(monster.atk, index === 0 ? 18 : 22);
    assert.equal(monster.spd, 3);
    assert.equal(monster.aim, 2 + index);
    assert.equal(randomValues.length, 0);
  }
  f.database.prepare('UPDATE monster_species SET base_aim = 0 WHERE id = ?').run('result');
  for (const [random, expected] of [[0, 0], [0.999999, 1]]) {
    randomValues = [0, 0, 0, random];
    assert.equal(createMonster(f.database, firstId, 'result').aim, expected);
  }
  f.database.prepare('UPDATE monster_species SET base_spd = 10 WHERE id = ?').run('result');
  for (const [random, expected] of [[0, 9], [0.999999, 11]]) {
    randomValues = [0, 0, random, 0];
    assert.equal(createMonster(f.database, firstId, 'result').spd, expected);
  }
  assert.deepEqual(f.database.prepare('SELECT * FROM monsters WHERE id = ?').get(fusionFirst), before);
});

test('fusion uses owned instances and independent rolled stats, with inverse parent order and tired monster', async context => {
  const f = await fusionFixture(context);
  const randomValues = [0, 0.5, 0.999999, 0.25];
  context.mock.method(Math, 'random', () => {
    const value = randomValues.shift();
    assert.notEqual(value, undefined);
    return value;
  });
  const response = await f.fuse({ firstMonsterId: fusionSecond, secondMonsterId: fusionFirst });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json() as { outcome: string; monster: { id: string; speciesId: string; maxHp: number; atk: number; spd: number; aim: number } };
  assert.equal(result.outcome, 'success');
  assert.deepEqual([result.monster.speciesId, result.monster.maxHp, result.monster.atk, result.monster.spd, result.monster.aim], ['result', 36, 10, 5, 0]);
  assert.deepEqual(f.database.prepare('SELECT id, user_id, species_id, max_hp, atk, spd, aim, tired_until FROM monsters WHERE user_id = ?').all(firstId), [
    { id: result.monster.id, user_id: firstId, species_id: 'result', max_hp: 36, atk: 10, spd: 5, aim: 0, tired_until: 0 },
  ]);
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE user_id = ?').pluck().get(secondId), 1);
  assert.deepEqual(f.database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(firstId), { crystals: 3, mushrooms: 4, souls: 5 });
  assert.equal(f.database.prepare('SELECT starters_granted_at FROM player_progress WHERE user_id = ?').pluck().get(firstId), null);
  assert.equal((await f.fuse({ firstMonsterId: fusionFirst, secondMonsterId: fusionSecond })).status, 404);
});

test('fusion rejects invalid ownership, same species and nonexistent recipe without changes', async context => {
  const f = await fusionFixture(context);
  const original = f.database.prepare('SELECT * FROM monsters ORDER BY id').all();
  assert.equal((await f.fuse({ firstMonsterId: fusionFirst, secondMonsterId: fusionExtra })).status, 404);
  assert.equal((await f.fuse({ firstMonsterId: fusionFirst, secondMonsterId: '00000000-0000-4000-8000-000000000099' })).status, 404);
  assert.equal((await f.fuse({ firstMonsterId: fusionFirst, secondMonsterId: fusionFirst })).status, 400);
  f.database.prepare('UPDATE monsters SET species_id = ? WHERE id = ?').run('alpha', fusionSecond);
  assert.equal((await f.fuse({ firstMonsterId: fusionFirst, secondMonsterId: fusionSecond })).status, 400);
  f.database.prepare('UPDATE monsters SET species_id = ? WHERE id = ?').run('beta', fusionSecond);
  f.database.prepare('DELETE FROM monster_recipes').run();
  const noRecipe = await f.fuse({ firstMonsterId: fusionFirst, secondMonsterId: fusionSecond });
  assert.equal(noRecipe.status, 200);
  assert.deepEqual(await noRecipe.json(), { outcome: 'no_recipe' });
  assert.deepEqual(f.database.prepare('SELECT * FROM monsters ORDER BY id').all(), original);
});

test('fusion requires origin, CSRF, authenticated session and valid bounded JSON', async context => {
  const f = await fusionFixture(context);
  const body = { firstMonsterId: fusionFirst, secondMonsterId: fusionSecond };
  const before = f.database.prepare('SELECT * FROM monsters ORDER BY id').all();
  assert.equal((await f.fuse(body, { cookie: '' })).status, 401);
  assert.equal((await f.fuse(body, { origin: '' })).status, 403);
  assert.equal((await f.fuse(body, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await f.fuse(body, { csrf: 'invalid' })).status, 403);
  assert.equal((await f.fuse(body, { contentType: 'text/plain' })).status, 415);
  assert.equal((await f.fuse(body, { raw: '{' })).status, 400);
  assert.equal((await f.fuse({ ...body, firstMonsterId: 'invalid' })).status, 400);
  assert.equal((await f.fuse(body, { raw: JSON.stringify({ ...body, extra: 'x' }) })).status, 400);
  assert.equal((await f.fuse(body, { raw: JSON.stringify({ ...body, extra: 'x'.repeat(17000) }) })).status, 413);
  const pending = await f.sessionCookie('pending');
  const pendingCsrf = await (await f.request('/api/auth/csrf', pending)).json() as { csrfToken: string };
  assert.equal((await f.fuse(body, { cookie: pending, csrf: pendingCsrf.csrfToken })).status, 401);
  f.database.prepare('UPDATE sessions SET expires_at = 1').run();
  const expired = await f.fuse(body);
  assert.equal(expired.status, 401);
  assert.equal(expired.headers.get('cache-control'), 'no-store');
  assert.deepEqual(f.database.prepare('SELECT * FROM monsters ORDER BY id').all(), before);
});

test('fusion rolls back on delete, insert and out-of-range statistic failures', async context => {
  const f = await fusionFixture(context);
  const before = f.database.prepare('SELECT * FROM monsters ORDER BY id').all();
  const body = { firstMonsterId: fusionFirst, secondMonsterId: fusionSecond };
  for (const trigger of [
    `CREATE TRIGGER fail_fusion BEFORE DELETE ON monsters WHEN OLD.id = '${fusionFirst}' BEGIN SELECT RAISE(ABORT, 'private failure'); END`,
    `CREATE TRIGGER fail_fusion BEFORE DELETE ON monsters WHEN OLD.id = '${fusionSecond}' BEGIN SELECT RAISE(ABORT, 'private failure'); END`,
    "CREATE TRIGGER fail_fusion BEFORE INSERT ON monsters BEGIN SELECT RAISE(ABORT, 'private failure'); END",
  ]) {
    f.database.exec(trigger);
    const response = await f.fuse(body);
    assert.equal(response.status, 500);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
    assert.deepEqual(f.database.prepare('SELECT * FROM monsters ORDER BY id').all(), before);
    f.database.exec('DROP TRIGGER fail_fusion');
  }
  f.database.prepare('UPDATE monster_species SET base_hp = ? WHERE id = ?').run(Number.MAX_SAFE_INTEGER, 'result');
  context.mock.method(Math, 'random', () => 0.999999);
  assert.equal((await f.fuse(body)).status, 500);
  assert.deepEqual(f.database.prepare('SELECT * FROM monsters ORDER BY id').all(), before);
  f.database.prepare('UPDATE monster_species SET base_hp = 40, base_aim = ? WHERE id = ?').run(Number.MAX_SAFE_INTEGER, 'result');
  assert.equal((await f.fuse(body)).status, 500);
  assert.deepEqual(f.database.prepare('SELECT * FROM monsters ORDER BY id').all(), before);
});

test('simultaneous fusion requests for the same pair create only one result', async context => {
  const f = await fusionFixture(context);
  const body = { firstMonsterId: fusionFirst, secondMonsterId: fusionSecond };
  const responses = await Promise.all([f.fuse(body), f.fuse(body)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 404]);
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE user_id = ?').pluck().get(firstId), 1);
  assert.equal(f.database.prepare('SELECT species_id FROM monsters WHERE user_id = ?').pluck().get(firstId), 'result');
});

const firstEgg = '00000000-0000-4000-8000-000000000021';
const secondEgg = '00000000-0000-4000-8000-000000000022';

async function eggApiFixture(context: TestContext) {
  const f = await fixture(context);
  f.addUser(firstId, 'First', 3, 4, 5);
  f.addUser(secondId, 'Second', 7, 8, 9);
  const addType = f.database.prepare('INSERT INTO egg_types VALUES (?, ?, 1, 1, 1, 1, 1, 1)');
  for (let tier = 1; tier <= 4; tier++) addType.run(tier, `/eggs/${tier}.png`);
  const addSpecies = f.database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  addSpecies.run('alpha', 1, 'normal', null, 40, 10, 5, 2, '/alpha.png', 'Alpha', 'Alfa');
  addSpecies.run('beta', 1, 'normal', null, 40, 10, 5, 2, '/beta.png', 'Beta', 'Beta');
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, ?, ?, ?)').run(firstEgg, firstId, 1, 1, 1);
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, ?, ?, ?)').run(secondEgg, secondId, 2, 1, 1);
  const firstCookie = await f.sessionCookie('first');
  const secondCookie = await f.sessionCookie('second');
  const csrfResponse = await f.request('/api/auth/csrf', firstCookie);
  const { csrfToken } = await csrfResponse.json() as { csrfToken: string };
  async function mutate(id: string, action: string, options: { cookie?: string; origin?: string; csrf?: string } = {}) {
    return fetch(`${f.base}/api/eggs/${id}/${action}`, {
      method: 'POST',
      headers: {
        Cookie: options.cookie ?? firstCookie,
        Origin: options.origin ?? 'http://localhost:5173',
        'X-CSRF-Token': options.csrf ?? csrfToken,
        Connection: 'close',
      },
    });
  }
  return { ...f, firstCookie, secondCookie, csrfToken, mutate };
}

test('egg list returns only session-owned eggs, capacity and server time without caching', async context => {
  const f = await eggApiFixture(context);
  const before = Date.now();
  const response = await f.request('/api/eggs?userId=' + secondId, f.firstCookie);
  const data = await response.json() as { eggs: unknown[]; capacity: number; serverTime: number };
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(data.eggs, [{ id: firstEgg, tier: 1, imagePath: '/eggs/1.png', createdAt: 1, readyAt: 1 }]);
  assert.equal(data.capacity, 4);
  assert.ok(data.serverTime >= before && data.serverTime <= Date.now());
  const second = await f.request('/api/eggs', f.secondCookie);
  const secondData = await second.json() as { eggs: { id: string }[] };
  assert.deepEqual(secondData.eggs.map(egg => egg.id), [secondEgg]);
});

test('egg routes require session, origin and CSRF, and do not expose test grant', async context => {
  const f = await eggApiFixture(context);
  const before = f.database.prepare('SELECT * FROM eggs ORDER BY id').all();
  const anonymous = await f.request('/api/eggs');
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.headers.get('cache-control'), 'no-store');
  const pending = await f.sessionCookie('pending');
  assert.equal((await f.request('/api/eggs', pending)).status, 401);
  for (const action of ['hatch', 'discard']) {
    for (const options of [{ cookie: '' }, { origin: '' }, { origin: 'https://evil.example' }, { csrf: '' }, { csrf: 'invalid' }]) {
      const response = await f.mutate(firstEgg, action, options);
      assert.equal(response.status, options.cookie === '' ? 401 : 403);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  }
  const pendingCsrf = await (await f.request('/api/auth/csrf', pending)).json() as { csrfToken: string };
  assert.equal((await f.mutate(firstEgg, 'hatch', { cookie: pending, csrf: pendingCsrf.csrfToken })).status, 401);
  assert.equal((await f.mutate(firstEgg, 'discard', { cookie: pending, csrf: pendingCsrf.csrfToken })).status, 401);
  const grant = await fetch(`${f.base}/api/eggs/grant`, { method: 'POST', headers: { Cookie: f.firstCookie, Connection: 'close' } });
  assert.equal(grant.status, 404);
  f.database.prepare('UPDATE sessions SET expires_at = 1').run();
  assert.equal((await f.request('/api/eggs', f.firstCookie)).status, 401);
  assert.equal((await f.mutate(firstEgg, 'hatch')).status, 401);
  assert.deepEqual(f.database.prepare('SELECT * FROM eggs ORDER BY id').all(), before);
});

test('egg mutations validate IDs, ownership, readiness, capacity and missing hatch data', async context => {
  const f = await eggApiFixture(context);
  const invalid = await f.mutate('invalid', 'hatch');
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: { code: 'INVALID_INPUT', message: 'A valid egg ID is required.' } });
  const foreign = await f.mutate(secondEgg, 'hatch');
  const missing = await f.mutate('00000000-0000-4000-8000-000000000099', 'hatch');
  assert.equal(foreign.status, 404);
  assert.equal(missing.status, 404);
  assert.deepEqual(await foreign.json(), await missing.json());
  assert.equal((await f.mutate(secondEgg, 'discard')).status, 404);
  f.database.prepare('UPDATE eggs SET ready_at = ? WHERE id = ?').run(Date.now() + 60000, firstEgg);
  const notReady = await f.mutate(firstEgg, 'hatch');
  assert.equal(notReady.status, 409);
  assert.equal((await notReady.json() as { error: { code: string } }).error.code, 'EGG_NOT_READY');
  f.database.prepare('UPDATE eggs SET ready_at = 1 WHERE id = ?').run(firstEgg);
  const insert = f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, 40, 10, 5, 2, 0, 1)');
  for (let i = 0; i < 8; i++) insert.run(`00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`, firstId, 'alpha');
  const full = await f.mutate(firstEgg, 'hatch');
  assert.equal(full.status, 409);
  assert.equal((await full.json() as { error: { code: string } }).error.code, 'MONSTER_CAPACITY_FULL');
  f.database.prepare('UPDATE player_progress SET monster_capacity_level = 1 WHERE user_id = ?').run(firstId);
  f.database.prepare('UPDATE monster_species SET tier = 2').run();
  const noSpecies = await f.mutate(firstEgg, 'hatch');
  assert.equal(noSpecies.status, 503);
  assert.equal((await noSpecies.json() as { error: { code: string } }).error.code, 'NO_ELIGIBLE_SPECIES');
  f.database.prepare('DELETE FROM egg_types WHERE tier = 4').run();
  const noCatalog = await f.request('/api/eggs', f.firstCookie);
  assert.equal(noCatalog.status, 503);
  assert.equal((await noCatalog.json() as { error: { code: string } }).error.code, 'CATALOG_UNAVAILABLE');
  assert.equal((await f.mutate(firstEgg, 'discard')).status, 503);
  assert.equal(f.database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(firstEgg), 1);
});

test('hatch returns persisted monster and concurrent attempts cannot consume an egg twice', async context => {
  const f = await eggApiFixture(context);
  const responses = await Promise.all([f.mutate(firstEgg, 'hatch'), f.mutate(firstEgg, 'hatch')]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 404]);
  for (const response of responses) assert.equal(response.headers.get('cache-control'), 'no-store');
  const success = responses.find(response => response.status === 200);
  assert.ok(success);
  const { monster } = await success.json() as { monster: { id: string; speciesId: string; maxHp: number; atk: number; spd: number; aim: number } };
  assert.ok(['alpha', 'beta'].includes(monster.speciesId));
  assert.deepEqual(f.database.prepare('SELECT species_id AS speciesId, max_hp AS maxHp, atk, spd, aim FROM monsters WHERE id = ? AND user_id = ?').get(monster.id, firstId), {
    speciesId: monster.speciesId, maxHp: monster.maxHp, atk: monster.atk, spd: monster.spd, aim: monster.aim,
  });
  assert.equal(f.database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(firstEgg), 0);
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE user_id = ?').pluck().get(firstId), 1);
});

test('discard returns actual rewards and concurrent attempts cannot reward twice', async context => {
  const f = await eggApiFixture(context);
  const responses = await Promise.all([f.mutate(firstEgg, 'discard'), f.mutate(firstEgg, 'discard')]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 404]);
  const success = responses.find(response => response.status === 200);
  assert.ok(success);
  assert.equal(success.headers.get('cache-control'), 'no-store');
  const { resources } = await success.json() as { resources: { crystals: number; mushrooms: number; souls: number } };
  for (const value of Object.values(resources)) assert.ok([0, 2, 4, 6].includes(value));
  assert.deepEqual(f.database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(firstId), {
    crystals: 3 + resources.crystals, mushrooms: 4 + resources.mushrooms, souls: 5 + resources.souls,
  });
  assert.equal(f.database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(firstEgg), 0);
});

test('concurrent hatch and discard cannot both consume the same egg', async context => {
  const f = await eggApiFixture(context);
  const responses = await Promise.all([f.mutate(firstEgg, 'hatch'), f.mutate(firstEgg, 'discard')]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 404]);
  const monsterCount = f.database.prepare('SELECT count(*) FROM monsters WHERE user_id = ?').pluck().get(firstId);
  assert.equal(monsterCount, responses[0].status === 200 ? 1 : 0);
  assert.equal(f.database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(firstEgg), 0);
  if (responses[0].status === 200) {
    assert.deepEqual(f.database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(firstId), { crystals: 3, mushrooms: 4, souls: 5 });
  }
});

test('egg HTTP failures are safe and roll back the mutation', async context => {
  const f = await eggApiFixture(context);
  f.database.exec("CREATE TRIGGER fail_hatch_http BEFORE INSERT ON monsters BEGIN SELECT RAISE(ABORT, 'private failure'); END");
  const response = await f.mutate(firstEgg, 'hatch');
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  assert.equal(f.database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(firstEgg), 1);
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE user_id = ?').pluck().get(firstId), 0);
});

test('egg routes retain production HTTPS and explicitly trusted proxy behavior', async context => {
  const f = await fixture(context, true);
  f.addUser(firstId, 'First', 0, 0, 0);
  const addType = f.database.prepare('INSERT INTO egg_types VALUES (?, ?, 1, 1, 1, 1, 1, 1)');
  for (let tier = 1; tier <= 4; tier++) addType.run(tier, `/eggs/${tier}.png`);
  const cookie = await f.sessionCookie('first');
  const insecure = await fetch(`${f.base}/api/eggs`, { headers: { Cookie: cookie, Connection: 'close' } });
  assert.equal(insecure.status, 403);
  assert.equal(insecure.headers.get('cache-control'), 'no-store');
  const secure = await f.request('/api/eggs', cookie);
  assert.equal(secure.status, 200);
  assert.deepEqual((await secure.json() as { eggs: unknown[] }).eggs, []);
});
