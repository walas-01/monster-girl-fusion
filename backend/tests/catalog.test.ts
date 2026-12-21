import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/database/database.ts';
import { runMigrations } from '../src/database/migrations.ts';

function fixture(context: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'monster-catalog-'));
  const dbPath = join(directory, 'fixture.sqlite');
  const jsonPath = join(directory, 'catalog.json');
  const database = openDatabase(dbPath, 'test');
  runMigrations(database);
  context.after(() => {
    if (database.open) database.close();
    rmSync(directory, { recursive: true, force: true });
  });
  function species(id: string) {
    return { id, name_en: id === 'example_slime' ? 'Example Slime' : id, name_es: id, tier: 1, type: 'normal', aspect: null, base_hp: 40, base_atk: 1, base_spd: 1, base_aim: 1, image_path: '/icons/test.png', recipes: [] as { parent1: string; parent2: string }[] };
  }
  const catalog = { monsters: [species('example_slime'), species('example_fur'), species('example_feather'), species('example_fusion')] };
  catalog.monsters[3].recipes = [
    { parent1: 'example_slime', parent2: 'example_fur' },
    { parent1: 'example_slime', parent2: 'example_feather' },
  ];
  function run(compiled = false, args = ['--database', dbPath, '--catalog', jsonPath, '--replace-recipes']) {
    const script = compiled ? '../dist/database/import-catalog.js' : '../src/database/import-catalog.ts';
    return spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
  }
  function save(value: unknown) { writeFileSync(jsonPath, JSON.stringify(value)); }
  return { database, catalog, run, save, dbPath, jsonPath };
}

test('source and compiled import update species, replace recipes and preserve owned stats and omitted species', context => {
  const f = fixture(context);
  f.save(f.catalog);
  assert.equal(f.run().status, 0);
  const id = '00000000-0000-4000-8000-000000000001';
  f.database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 5, 6, 7, 1)').run(id, 'subject', 'x@example.invalid', 'Player');
  f.database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL, 3)').run(id);
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, 42, 2, 3, 4, 0, 1)').run('00000000-0000-4000-8000-000000000002', id, 'example_slime');
  f.catalog.monsters[0].base_hp = 99;
  f.catalog.monsters[0].name_en = 'Changed';
  f.catalog.monsters[3].recipes = [f.catalog.monsters[3].recipes[0]];
  f.catalog.monsters.splice(2, 1);
  f.save(f.catalog);
  assert.equal(f.run(true).status, 0);
  assert.deepEqual(f.database.prepare('SELECT base_hp, name_en FROM monster_species WHERE id = ?').get('example_slime'), { base_hp: 99, name_en: 'Changed' });
  assert.equal(f.database.prepare('SELECT count(*) FROM monster_species').pluck().get(), 4);
  assert.equal(f.database.prepare('SELECT count(*) FROM monster_recipes').pluck().get(), 1);
  assert.equal(f.database.prepare('SELECT max_hp FROM monsters').pluck().get(), 42);
  assert.equal(f.database.prepare('SELECT crystals FROM users').pluck().get(), 5);
});

test('invalid catalogs and missing confirmation do not change the database', context => {
  const f = fixture(context);
  f.save(f.catalog);
  assert.equal(f.run().status, 0);
  const before = f.database.prepare('SELECT * FROM monster_recipes ORDER BY input_a_species_id, input_b_species_id').all();
  const duplicate = structuredClone(f.catalog);
  duplicate.monsters[3].recipes.push({ parent1: 'example_fur', parent2: 'example_slime' });
  for (const invalid of [{ monsters: [] }, duplicate, { monsters: [{ ...f.catalog.monsters[0], recipes: [{ parent1: 'example_slime', parent2: 'missing' }] }] }]) {
    f.save(invalid);
    assert.notEqual(f.run().status, 0);
    assert.deepEqual(f.database.prepare('SELECT * FROM monster_recipes ORDER BY input_a_species_id, input_b_species_id').all(), before);
  }
  f.save(f.catalog);
  assert.notEqual(f.run(false, ['--database', f.dbPath, '--catalog', f.jsonPath]).status, 0);
});

test('write failures roll back species changes and recipes', context => {
  const f = fixture(context);
  f.save(f.catalog);
  assert.equal(f.run().status, 0);
  f.database.exec("CREATE TRIGGER fail_recipe BEFORE INSERT ON monster_recipes BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  f.catalog.monsters[0].name_en = 'Must Roll Back';
  f.save(f.catalog);
  assert.notEqual(f.run().status, 0);
  assert.equal(f.database.prepare('SELECT name_en FROM monster_species WHERE id = ?').pluck().get('example_slime'), 'Example Slime');
  assert.equal(f.database.prepare('SELECT count(*) FROM monster_recipes').pluck().get(), 2);
});

test('portable relative image paths are stored as root-relative frontend paths', context => {
  const f = fixture(context);
  f.catalog.monsters[0].image_path = 'monsters/slime.png';
  f.save(f.catalog);
  assert.equal(f.run().status, 0);
  assert.equal(f.database.prepare('SELECT image_path FROM monster_species WHERE id = ?').pluck().get('example_slime'), '/monsters/slime.png');
});

function enemyCatalog() {
  function enemy(id: string, tier: number) {
    return { id, name_en: id, name_es: `${id} es`, tier, type: 'normal', aspect: null as string | null, base_hp: 40, base_atk: 5, base_spd: 3, base_aim: 2, image_path: `enemies/${id}.png` };
  }
  return { enemies: [enemy('first', 1), enemy('second', 4)] };
}

function runEnemyImport(dbPath: string, jsonPath: string, compiled = false, confirm = true) {
  const script = compiled ? '../dist/database/import-enemy-catalog.js' : '../src/database/import-enemy-catalog.ts';
  const args = [fileURLToPath(new URL(script, import.meta.url)), '--database', dbPath, '--catalog', jsonPath];
  if (confirm) args.push('--replace-enemies');
  return spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
}

test('enemy catalog source and compiled imports synchronize definitions and preserve other domains', context => {
  const f = fixture(context);
  f.save(f.catalog);
  assert.equal(f.run().status, 0);
  const user = '00000000-0000-4000-8000-000000000001';
  f.database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 5, 6, 7, 1)').run(user, 'subject', 'x@example.invalid', 'Player');
  f.database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL, 3)').run(user);
  f.database.prepare('INSERT INTO monsters VALUES (?, ?, ?, 42, 2, 3, 4, 0, 1)').run('00000000-0000-4000-8000-000000000002', user, 'example_slime');
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, 1, 1, 2)').run('00000000-0000-4000-8000-000000000003', user);
  f.database.prepare("INSERT INTO sessions VALUES ('test-session', 100, '{}')").run();
  const tables = ['users', 'player_progress', 'sessions', 'monster_species', 'monsters', 'monster_recipes', 'eggs', 'egg_types'];
  const before = tables.map(table => f.database.prepare(`SELECT * FROM ${table}`).all());
  const catalog = enemyCatalog();
  f.save(catalog);
  const first = runEnemyImport(f.dbPath, f.jsonPath);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(f.database.prepare('SELECT id, difficulty, image_path FROM enemy_species ORDER BY id').all(), [
    { id: 'first', difficulty: 1, image_path: '/enemies/first.png' },
    { id: 'second', difficulty: 4, image_path: '/enemies/second.png' },
  ]);
  catalog.enemies[0].tier = 3;
  catalog.enemies[0].name_es = 'Actualizado';
  catalog.enemies[0].aspect = 'example';
  catalog.enemies.splice(1, 1);
  f.save(catalog);
  const second = runEnemyImport(f.dbPath, f.jsonPath, true);
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(f.database.prepare('SELECT id, difficulty, name_es, aspect FROM enemy_species').all(), [{ id: 'first', difficulty: 3, name_es: 'Actualizado', aspect: 'example' }]);
  const after = f.database.prepare('SELECT * FROM enemy_species').all();
  assert.equal(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
  assert.deepEqual(f.database.prepare('SELECT * FROM enemy_species').all(), after);
  assert.deepEqual(tables.map(table => f.database.prepare(`SELECT * FROM ${table}`).all()), before);
});

test('enemy catalog rejects invalid inputs and missing replacement confirmation without changes', context => {
  const f = fixture(context);
  const catalog = enemyCatalog();
  f.save(catalog);
  assert.equal(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
  const before = f.database.prepare('SELECT * FROM enemy_species ORDER BY id').all();
  const invalid: unknown[] = [null, {}, { enemies: [] }, { enemies: [catalog.enemies[0], catalog.enemies[0]] }];
  for (const change of [
    { id: '' }, { name_en: '' }, { name_es: null }, { tier: 0 }, { tier: 5 }, { tier: 1.5 },
    { type: '' }, { aspect: '' }, { base_hp: 0 }, { base_atk: -1 }, { base_spd: 1.5 }, { base_aim: Number.MAX_SAFE_INTEGER + 1 },
    { image_path: '' }, { image_path: '//external' }, { image_path: '../private.png' }, { image_path: 'enemies\\bad.png' }, { image_path: 'enemies/a.png?x' },
  ]) {
    const copy = structuredClone(catalog);
    Object.assign(copy.enemies[0], change);
    invalid.push(copy);
  }
  for (const value of invalid) {
    f.save(value);
    assert.notEqual(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
    assert.deepEqual(f.database.prepare('SELECT * FROM enemy_species ORDER BY id').all(), before);
  }
  writeFileSync(f.jsonPath, '{');
  assert.notEqual(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
  f.save(catalog);
  assert.notEqual(runEnemyImport(f.dbPath, f.jsonPath, false, false).status, 0);
  assert.notEqual(runEnemyImport(f.dbPath + '.missing', f.jsonPath).status, 0);
  assert.deepEqual(f.database.prepare('SELECT * FROM enemy_species ORDER BY id').all(), before);
});

test('enemy catalog rolls back updates when writes or removals fail', context => {
  const f = fixture(context);
  const catalog = enemyCatalog();
  f.save(catalog);
  assert.equal(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
  const before = f.database.prepare('SELECT * FROM enemy_species ORDER BY id').all();
  catalog.enemies[0].name_en = 'Changed';
  catalog.enemies.splice(1, 1);
  f.save(catalog);
  f.database.exec("CREATE TRIGGER fail_enemy_update BEFORE UPDATE ON enemy_species BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.notEqual(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
  assert.deepEqual(f.database.prepare('SELECT * FROM enemy_species ORDER BY id').all(), before);
  f.database.exec('DROP TRIGGER fail_enemy_update');
  f.database.exec("CREATE TRIGGER fail_enemy_delete BEFORE DELETE ON enemy_species BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.notEqual(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
  assert.deepEqual(f.database.prepare('SELECT * FROM enemy_species ORDER BY id').all(), before);
  f.database.exec('DROP TRIGGER fail_enemy_delete');
  f.database.exec('CREATE TRIGGER ignore_enemy_delete BEFORE DELETE ON enemy_species BEGIN SELECT RAISE(IGNORE); END');
  assert.notEqual(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
  assert.deepEqual(f.database.prepare('SELECT * FROM enemy_species ORDER BY id').all(), before);
});

test('enemy catalog honors foreign keys and rolls back when an omitted enemy is referenced', context => {
  const f = fixture(context);
  const catalog = enemyCatalog();
  f.save(catalog);
  assert.equal(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
  f.database.exec("CREATE TABLE enemy_reference (enemy_id TEXT NOT NULL REFERENCES enemy_species(id) ON DELETE RESTRICT); INSERT INTO enemy_reference VALUES ('second')");
  const before = f.database.prepare('SELECT * FROM enemy_species ORDER BY id').all();
  catalog.enemies[0].name_en = 'Changed';
  catalog.enemies.pop();
  f.save(catalog);
  assert.notEqual(runEnemyImport(f.dbPath, f.jsonPath).status, 0);
  assert.deepEqual(f.database.prepare('SELECT * FROM enemy_species ORDER BY id').all(), before);
  assert.equal(f.database.prepare('SELECT enemy_id FROM enemy_reference').pluck().get(), 'second');
});

test('the editable enemy JSON imports all its definitions into disposable storage', context => {
  const f = fixture(context);
  const example = fileURLToPath(new URL('../src/database/enemy-catalog.json', import.meta.url));
  const result = runEnemyImport(f.dbPath, example);
  assert.equal(result.status, 0, result.stderr);
  const catalog = JSON.parse(readFileSync(example, 'utf8')) as {
    enemies: Array<{ id: string; tier: number; image_path: string }>;
  };
  const expected = catalog.enemies.map((enemy) => ({
    id: enemy.id,
    difficulty: enemy.tier,
    image_path: enemy.image_path.startsWith('/') ? enemy.image_path : `/${enemy.image_path}`,
  })).sort((first, second) => first.id < second.id ? -1 : first.id > second.id ? 1 : 0);
  assert.deepEqual(f.database.prepare('SELECT id, difficulty, image_path FROM enemy_species ORDER BY id').all(), expected);
});

function eggCatalog() {
  return { eggs: [1, 2, 3, 4].map(tier => ({ tier, image_path: `eggs/test-${tier}.png`, incubation_minutes: [1, 2, 3, 4, 5, 6] })) };
}

function runEggImport(dbPath: string, jsonPath: string, compiled = false) {
  const script = compiled ? '../dist/database/import-egg-catalog.js' : '../src/database/import-egg-catalog.ts';
  return spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), '--database', dbPath, '--catalog', jsonPath], {
    encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' },
  });
}

test('egg catalog source and compiled imports preserve existing eggs and update only definitions', context => {
  const f = fixture(context);
  const catalog = eggCatalog();
  f.save(catalog);
  const userId = '00000000-0000-4000-8000-000000000001';
  const eggId = '00000000-0000-4000-8000-000000000002';
  f.database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 5, 6, 7, 1)').run(userId, 'subject', 'x@example.invalid', 'Player');
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, ?, ?, ?)').run(eggId, userId, 2, 100, 200);
  const existingEgg = f.database.prepare('SELECT * FROM eggs').all();
  const first = runEggImport(f.dbPath, f.jsonPath);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(f.database.prepare('SELECT * FROM egg_types WHERE tier = 2').get(), {
    tier: 2, image_path: '/eggs/test-2.png', minutes_0: 1, minutes_1: 2, minutes_2: 3, minutes_3: 4, minutes_4: 5, minutes_5: 6,
  });
  catalog.eggs[1].image_path = '/eggs/updated.png';
  catalog.eggs[1].incubation_minutes[0] = 9;
  f.save(catalog);
  const second = runEggImport(f.dbPath, f.jsonPath, true);
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(f.database.prepare('SELECT * FROM eggs').all(), existingEgg);
  assert.deepEqual(f.database.prepare('SELECT image_path, minutes_0 FROM egg_types WHERE tier = 2').get(), { image_path: '/eggs/updated.png', minutes_0: 9 });
  assert.equal(f.database.prepare('SELECT count(*) FROM egg_types').pluck().get(), 4);
});

test('egg catalog rejects invalid definitions without changing existing types', context => {
  const f = fixture(context);
  const catalog = eggCatalog();
  f.save(catalog);
  assert.equal(runEggImport(f.dbPath, f.jsonPath).status, 0);
  const before = f.database.prepare('SELECT * FROM egg_types ORDER BY tier').all();
  const invalid: unknown[] = [null, {}, { eggs: [] }, { eggs: catalog.eggs.slice(0, 3) }];
  for (const change of [
    { tier: 0 }, { tier: 5 }, { tier: 1.5 }, { tier: 2 },
    { image_path: '' }, { image_path: '//external' }, { image_path: '../private.png' }, { image_path: 'eggs\\invalid.png' }, { image_path: '/eggs/a.png?x' },
    { incubation_minutes: [1, 2, 3] }, { incubation_minutes: [1, 2, 3, 4, 5, 0] },
    { incubation_minutes: [1, 2, 3, 4, 5, 1.5] }, { incubation_minutes: [1, 2, 3, 4, 5, 150119987580] },
  ]) {
    const copy = structuredClone(catalog);
    Object.assign(copy.eggs[0], change);
    invalid.push(copy);
  }
  for (const value of invalid) {
    f.save(value);
    const result = runEggImport(f.dbPath, f.jsonPath);
    assert.notEqual(result.status, 0);
    assert.deepEqual(f.database.prepare('SELECT * FROM egg_types ORDER BY tier').all(), before);
  }
  writeFileSync(f.jsonPath, '{');
  assert.notEqual(runEggImport(f.dbPath, f.jsonPath).status, 0);
  assert.deepEqual(f.database.prepare('SELECT * FROM egg_types ORDER BY tier').all(), before);
  f.save(catalog);
  assert.notEqual(runEggImport(f.dbPath + '.missing', f.jsonPath).status, 0);
});

test('egg catalog rolls back every update when a later write fails', context => {
  const f = fixture(context);
  const catalog = eggCatalog();
  f.save(catalog);
  assert.equal(runEggImport(f.dbPath, f.jsonPath).status, 0);
  const before = f.database.prepare('SELECT * FROM egg_types ORDER BY tier').all();
  f.database.exec("CREATE TRIGGER fail_egg_type BEFORE UPDATE ON egg_types WHEN OLD.tier = 3 BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  for (const egg of catalog.eggs) egg.image_path = `/eggs/updated-${egg.tier}.png`;
  f.save(catalog);
  assert.notEqual(runEggImport(f.dbPath, f.jsonPath).status, 0);
  assert.deepEqual(f.database.prepare('SELECT * FROM egg_types ORDER BY tier').all(), before);
});

test('test egg command validates destination and grants only available lower tiers', context => {
  const f = fixture(context);
  f.save(eggCatalog());
  assert.equal(runEggImport(f.dbPath, f.jsonPath).status, 0);
  const userId = '00000000-0000-4000-8000-000000000001';
  f.database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 5, 6, 7, 1)').run(userId, 'subject', 'x@example.invalid', 'Player');
  f.database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL, 3)').run(userId);
  const script = fileURLToPath(new URL('../src/database/grant-test-eggs.mjs', import.meta.url));
  function run(args: string[], nodeEnv = 'test') {
    return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, NODE_ENV: nodeEnv } });
  }
  const args = ['--database', f.dbPath, '--username', 'player'];
  assert.notEqual(run(args, 'production').status, 0);
  assert.notEqual(run(['--database', f.dbPath]).status, 0);
  assert.notEqual(run(['--database', f.dbPath + '.missing', '--username', 'player']).status, 0);
  assert.notEqual(run(['--database', f.dbPath, '--username', 'missing']).status, 0);
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, 4, 0, 1)').run('00000000-0000-4000-8000-000000000002', userId);
  f.database.prepare('INSERT INTO eggs VALUES (?, ?, 4, 0, 1)').run('00000000-0000-4000-8000-000000000003', userId);
  const partial = run(args);
  assert.equal(partial.status, 0, partial.stderr);
  assert.match(partial.stdout, /Added 2 test eggs/);
  assert.deepEqual(f.database.prepare('SELECT tier FROM eggs WHERE created_at > 0 ORDER BY tier').all(), [{ tier: 1 }, { tier: 2 }]);
  const full = run(args);
  assert.equal(full.status, 0, full.stderr);
  assert.match(full.stdout, /Added 0 test eggs/);
});

test('test egg command rejects incomplete catalog and rolls back a partial insertion', context => {
  const f = fixture(context);
  const userId = '00000000-0000-4000-8000-000000000001';
  f.database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 0, 0, 0, 1)').run(userId, 'subject', 'x@example.invalid', 'Player');
  f.database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL, 3)').run(userId);
  const script = fileURLToPath(new URL('../src/database/grant-test-eggs.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [script, '--database', f.dbPath, '--username', 'Player'], { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
  assert.notEqual(run().status, 0);
  f.save(eggCatalog());
  assert.equal(runEggImport(f.dbPath, f.jsonPath).status, 0);
  f.database.exec("CREATE TRIGGER fail_egg BEFORE INSERT ON eggs WHEN NEW.tier = 2 BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.notEqual(run().status, 0);
  assert.equal(f.database.prepare('SELECT count(*) FROM eggs').pluck().get(), 0);
});

test('test grant requires explicit existing storage and username, rejects production, and adds one per species on each run', context => {
  const f = fixture(context);
  f.save(f.catalog);
  assert.equal(f.run().status, 0);
  const userId = '00000000-0000-4000-8000-000000000001';
  f.database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 5, 6, 7, 1)').run(userId, 'subject', 'x@example.invalid', 'Player');
  f.database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL, 3)').run(userId);
  const script = fileURLToPath(new URL('../src/database/grant-test-monsters.mjs', import.meta.url));
  function run(args: string[], nodeEnv = 'test', random?: number) {
    let command = [script, ...args];
    if (random !== undefined) {
      const setup = `Math.random = () => ${random}; const script = process.argv.splice(1, 1)[0]; await import(script);`;
      command = ['--input-type=module', '-e', setup, new URL('../src/database/grant-test-monsters.mjs', import.meta.url).href, ...args];
    }
    return spawnSync(process.execPath, command, { encoding: 'utf8', env: { ...process.env, NODE_ENV: nodeEnv } });
  }
  const args = ['--database', f.dbPath, '--username', 'player'];
  assert.notEqual(run(args, 'production').status, 0);
  assert.notEqual(run(['--database', f.dbPath]).status, 0);
  assert.notEqual(run(['--database', f.dbPath + '.missing', '--username', 'player']).status, 0);
  assert.notEqual(run(['--database', f.dbPath, '--username', 'missing']).status, 0);
  const minimum = run(args, 'test', 0);
  assert.equal(minimum.status, 0, minimum.stderr);
  const maximum = run(args, 'test', 0.999999);
  assert.equal(maximum.status, 0, maximum.stderr);
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters').pluck().get(), 8);
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE max_hp BETWEEN 36 AND 44 AND atk = 1 AND spd = 1 AND aim BETWEEN 0 AND 2').pluck().get(), 8);
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE max_hp = 36 AND aim = 0').pluck().get(), 4);
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters WHERE max_hp = 44 AND aim = 2').pluck().get(), 4);
  assert.equal(f.database.prepare('SELECT starters_granted_at FROM player_progress').pluck().get(), null);
  assert.equal(f.database.prepare('SELECT crystals FROM users').pluck().get(), 5);
});

test('test grant failure is atomic and an empty catalog is rejected', context => {
  const f = fixture(context);
  const userId = '00000000-0000-4000-8000-000000000001';
  f.database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 0, 0, 0, 1)').run(userId, 'subject', 'x@example.invalid', 'Player');
  f.database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL, 3)').run(userId);
  const script = fileURLToPath(new URL('../src/database/grant-test-monsters.mjs', import.meta.url));
  function run() {
    return spawnSync(process.execPath, [script, '--database', f.dbPath, '--username', 'Player'], { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
  }
  assert.notEqual(run().status, 0);
  f.save(f.catalog);
  assert.equal(f.run().status, 0);
  f.database.exec("CREATE TRIGGER fail_grant BEFORE INSERT ON monsters WHEN NEW.species_id = 'example_fur' BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.notEqual(run().status, 0);
  assert.equal(f.database.prepare('SELECT count(*) FROM monsters').pluck().get(), 0);
});
