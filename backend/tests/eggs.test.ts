import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { openDatabase } from '../src/database/database.ts';
import { runMigrations } from '../src/database/migrations.ts';
import { discardEgg, EggError, getPlayerEggs, grantTestEggs, hatchEgg } from '../src/services/eggs.ts';

const user = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';

function fixture(context: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'monster-eggs-'));
  const path = join(directory, 'test.sqlite');
  const database = openDatabase(path, 'test');
  runMigrations(database);
  context.after(() => { if (database.open) database.close(); rmSync(directory, { recursive: true, force: true }); });
  const addUser = database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 0, 0, 0, 1)');
  const addProgress = database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL, 3)');
  for (const [id, username] of [[user, 'First'], [other, 'Second']]) {
    addUser.run(id, username, `${username}@example.invalid`, username);
    addProgress.run(id);
  }
  const addType = database.prepare('INSERT INTO egg_types VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (let tier = 1; tier <= 4; tier++) addType.run(tier, `/eggs/${tier}.png`, tier, 2, 3, 4, 5, 6);
  const addSpecies = database.prepare('INSERT INTO monster_species VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const id of ['alpha', 'beta', 'fusion']) addSpecies.run(id, 1, 'fur', null, 40, 5, 5, 2, '/test.png', id, id);
  addSpecies.run('other-tier', 2, 'fur', null, 40, 5, 5, 2, '/test.png', 'Other', 'Other');
  database.prepare('INSERT INTO monster_recipes VALUES (?, ?, ?)').run('alpha', 'beta', 'fusion');
  function addEgg(owner = user, tier = 1, readyAt = 1000): string {
    const id = randomUUID();
    database.prepare('INSERT INTO eggs VALUES (?, ?, ?, 0, ?)').run(id, owner, tier, readyAt);
    return id;
  }
  return { database, path, addEgg };
}

function expectEggError(action: () => unknown, code: string): void {
  assert.throws(action, (error: unknown) => error instanceof EggError && error.code === code);
}

test('test grant enforces capacity, grants lower tiers first and fixes times by speed level', context => {
  const { database, addEgg } = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  addEgg(); addEgg();
  assert.equal(grantTestEggs(database, 'first'), 2);
  assert.deepEqual(database.prepare('SELECT tier, created_at, ready_at FROM eggs WHERE created_at = 1000 ORDER BY tier').all(), [
    { tier: 1, created_at: 1000, ready_at: 61_000 }, { tier: 2, created_at: 1000, ready_at: 121_000 },
  ]);
  assert.equal(grantTestEggs(database, 'First'), 0);
  database.prepare('UPDATE player_progress SET egg_capacity_level = 2, incubation_speed_level = 99 WHERE user_id = ?').run(user);
  assert.equal(grantTestEggs(database, 'First'), 4);
  assert.deepEqual(database.prepare('SELECT tier, ready_at FROM eggs WHERE created_at = 1000 AND ready_at = 361000 ORDER BY tier').all(), [
    { tier: 1, ready_at: 361000 }, { tier: 2, ready_at: 361000 }, { tier: 3, ready_at: 361000 }, { tier: 4, ready_at: 361000 },
  ]);
  assert.deepEqual(database.prepare('SELECT tier, ready_at FROM eggs WHERE ready_at IN (61000, 121000) ORDER BY tier').all(), [
    { tier: 1, ready_at: 61000 }, { tier: 2, ready_at: 121000 },
  ]);
  assert.equal(getPlayerEggs(database, user).capacity, 10);
});

test('missing user, incomplete catalog, oversized capacity and invalid time never create eggs', context => {
  const { database } = fixture(context);
  expectEggError(() => grantTestEggs(database, 'Missing'), 'USER_NOT_FOUND');
  database.prepare('DELETE FROM egg_types WHERE tier = 4').run();
  expectEggError(() => grantTestEggs(database, 'First'), 'CATALOG_UNAVAILABLE');
  expectEggError(() => getPlayerEggs(database, user), 'CATALOG_UNAVAILABLE');
  database.prepare("INSERT INTO egg_types VALUES (4, '/eggs/4.png', 1, 1, 1, 1, 1, 1)").run();
  database.prepare('UPDATE player_progress SET egg_capacity_level = ? WHERE user_id = ?').run(Number.MAX_SAFE_INTEGER, user);
  assert.throws(() => grantTestEggs(database, 'First'), /capacity/);
  database.prepare('UPDATE player_progress SET egg_capacity_level = 0 WHERE user_id = ?').run(user);
  context.mock.method(Date, 'now', () => Number.MAX_SAFE_INTEGER);
  assert.throws(() => grantTestEggs(database, 'First'), /ready time/);
  assert.equal(database.prepare('SELECT count(*) FROM eggs').pluck().get(), 0);
});

test('grant uses each speed level and clamps levels above five', context => {
  const { database } = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  for (const [level, minutes] of [[0, 4], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [99, 6]]) {
    database.prepare('DELETE FROM eggs').run();
    database.prepare('UPDATE player_progress SET incubation_speed_level = ? WHERE user_id = ?').run(level, user);
    assert.equal(grantTestEggs(database, 'First'), 4);
    assert.equal(database.prepare('SELECT ready_at FROM eggs WHERE tier = 4').pluck().get(), 1000 + minutes * 60_000);
  }
});

test('egg list returns only the requested owner with persisted times and server time', context => {
  const { database, addEgg } = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  const own = addEgg(user, 2, 2000);
  addEgg(other, 3, 3000);
  assert.deepEqual(getPlayerEggs(database, user), {
    eggs: [{ id: own, tier: 2, imagePath: '/eggs/2.png', createdAt: 0, readyAt: 2000 }],
    capacity: 4,
    serverTime: 1000,
  });
});

test('hatching checks ownership, readiness, capacity and missing candidates without consuming the egg', context => {
  const { database, addEgg } = fixture(context);
  context.mock.method(Date, 'now', () => 999);
  const egg = addEgg();
  expectEggError(() => hatchEgg(database, other, egg), 'EGG_NOT_FOUND');
  expectEggError(() => hatchEgg(database, user, egg), 'NOT_READY');
  context.mock.method(Date, 'now', () => 1000);
  const insertMonster = database.prepare('INSERT INTO monsters VALUES (?, ?, ?, 40, 5, 5, 2, 0, 1)');
  for (let i = 0; i < 8; i++) insertMonster.run(randomUUID(), user, 'alpha');
  expectEggError(() => hatchEgg(database, user, egg), 'MONSTER_CAPACITY_FULL');
  database.prepare('UPDATE player_progress SET monster_capacity_level = 1 WHERE user_id = ?').run(user);
  database.prepare("UPDATE monster_species SET tier = 2 WHERE id IN ('alpha', 'beta')").run();
  expectEggError(() => hatchEgg(database, user, egg), 'NO_ELIGIBLE_SPECIES');
  assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(egg), 1);
});

test('hatching at the boundary selects eligible species and consumes exactly one egg', context => {
  const { database, addEgg } = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  context.mock.method(Math, 'random', () => 0.999999);
  const egg = addEgg();
  const monster = hatchEgg(database, user, egg);
  assert.equal(monster.speciesId, 'beta');
  assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(egg), 0);
  assert.deepEqual(database.prepare('SELECT user_id, species_id FROM monsters WHERE id = ?').get(monster.id), { user_id: user, species_id: 'beta' });
  expectEggError(() => hatchEgg(database, user, egg), 'EGG_NOT_FOUND');
});

test('hatching respects an upgraded monster capacity even after test grants exceed the base', context => {
  const { database, addEgg } = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  const insert = database.prepare('INSERT INTO monsters VALUES (?, ?, ?, 40, 5, 5, 2, 0, 1)');
  for (let i = 0; i < 8; i++) insert.run(randomUUID(), user, 'alpha');
  database.prepare('UPDATE player_progress SET monster_capacity_level = 1 WHERE user_id = ?').run(user);
  const egg = addEgg();
  hatchEgg(database, user, egg);
  assert.equal(database.prepare('SELECT count(*) FROM monsters WHERE user_id = ?').pluck().get(user), 9);
});

test('hatching rolls back egg consumption if monster creation fails', context => {
  const { database, addEgg } = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  const egg = addEgg();
  database.exec("CREATE TRIGGER fail_hatch BEFORE INSERT ON monsters BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.throws(() => hatchEgg(database, user, egg));
  assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(egg), 1);
  assert.equal(database.prepare('SELECT count(*) FROM monsters').pluck().get(), 0);
});

test('discard independently awards resources with the ready multiplier and cannot be repeated', context => {
  const { database, addEgg } = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  let rolls = [0, 0.3, 0.999999, 0.5, 0.75, 0];
  context.mock.method(Math, 'random', () => { const value = rolls.shift(); assert.notEqual(value, undefined); return value; });
  const notReady = addEgg(user, 3, 1001);
  const ready = addEgg(user, 4, 1000);
  assert.deepEqual(discardEgg(database, user, notReady), { crystals: 0, mushrooms: 3, souls: 9 });
  assert.deepEqual(discardEgg(database, user, ready), { crystals: 16, mushrooms: 24, souls: 0 });
  assert.deepEqual(database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(user), { crystals: 16, mushrooms: 27, souls: 9 });
  expectEggError(() => discardEgg(database, user, ready), 'EGG_NOT_FOUND');
  assert.equal(rolls.length, 0);
});

test('discard enforces ownership, catalog and resource limits and rolls back failed writes', context => {
  const { database, addEgg } = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  context.mock.method(Math, 'random', () => 0.999999);
  const egg = addEgg();
  expectEggError(() => discardEgg(database, other, egg), 'EGG_NOT_FOUND');
  database.prepare('DELETE FROM egg_types WHERE tier = 4').run();
  expectEggError(() => discardEgg(database, user, egg), 'CATALOG_UNAVAILABLE');
  database.prepare("INSERT INTO egg_types VALUES (4, '/eggs/4.png', 1, 1, 1, 1, 1, 1)").run();
  database.prepare('UPDATE users SET crystals = ? WHERE id = ?').run(Number.MAX_SAFE_INTEGER, user);
  assert.throws(() => discardEgg(database, user, egg), /resources/);
  database.prepare('UPDATE users SET crystals = 0 WHERE id = ?').run(user);
  database.exec("CREATE TRIGGER fail_reward BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.throws(() => discardEgg(database, user, egg));
  assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(egg), 1);
  assert.deepEqual(database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(user), { crystals: 0, mushrooms: 0, souls: 0 });
});

test('ignored egg inserts and resource updates do not commit partial operations', context => {
  const { database, addEgg } = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  database.exec('CREATE TRIGGER ignore_egg BEFORE INSERT ON eggs WHEN NEW.tier = 2 BEGIN SELECT RAISE(IGNORE); END');
  assert.throws(() => grantTestEggs(database, 'First'), /creation failed/);
  assert.equal(database.prepare('SELECT count(*) FROM eggs').pluck().get(), 0);
  database.exec('DROP TRIGGER ignore_egg');
  const egg = addEgg();
  database.exec('CREATE TRIGGER ignore_reward BEFORE UPDATE ON users BEGIN SELECT RAISE(IGNORE); END');
  assert.throws(() => discardEgg(database, user, egg), /resource update failed/);
  assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(egg), 1);
});

for (const action of ['hatchEgg', 'discardEgg'] as const) {
  test(`concurrent ${action} calls on separate connections consume one egg once`, { timeout: 15000 }, async context => {
    const { database, path, addEgg } = fixture(context);
    const egg = addEgg();
    const databaseModule = new URL('../dist/database/database.js', import.meta.url).href;
    const eggModule = new URL('../dist/services/eggs.js', import.meta.url).href;
    const source = `
      import { openDatabase } from ${JSON.stringify(databaseModule)};
      import { ${action} } from ${JSON.stringify(eggModule)};
      const [path, user, egg] = process.argv.slice(1);
      const database = openDatabase(path, 'test');
      process.stdout.write('ready\\n');
      process.stdin.once('data', () => {
        try { ${action}(database, user, egg); console.log('success'); }
        catch (error) { console.log(error.code ?? 'unexpected'); }
        finally { database.close(); }
      });
    `;
    const workers = [0, 1].map(() => spawn(process.execPath, ['--input-type=module', '-e', source, path, user, egg], { stdio: ['pipe', 'pipe', 'pipe'] }));
    context.after(() => { for (const worker of workers) if (worker.exitCode === null) worker.kill(); });
    const outputs = ['', ''];
    const ready = workers.map((worker, index) => new Promise<void>((resolve, reject) => {
      worker.on('error', reject);
      worker.stdout.on('data', (chunk: Buffer) => {
        outputs[index] += chunk.toString();
        if (outputs[index].includes('ready\n')) resolve();
      });
      worker.once('close', code => { if (code !== 0) reject(new Error(`Worker exited with ${code}`)); });
    }));
    const finished = workers.map(worker => new Promise<number | null>((resolve, reject) => {
      worker.once('error', reject);
      worker.once('close', resolve);
    }));
    await Promise.all(ready);
    for (const worker of workers) worker.stdin.end('go');
    assert.deepEqual(await Promise.all(finished), [0, 0]);
    assert.deepEqual(outputs.map(output => output.trim().split('\n').at(-1)).sort(), ['EGG_NOT_FOUND', 'success']);
    assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE id = ?').pluck().get(egg), 0);
    const monsterCount = database.prepare('SELECT count(*) FROM monsters WHERE user_id = ?').pluck().get(user);
    assert.equal(monsterCount, action === 'hatchEgg' ? 1 : 0);
  });
}
