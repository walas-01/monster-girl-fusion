import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  f.database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL)').run(id);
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

test('test grant requires explicit existing storage and username, rejects production, and adds one per species on each run', context => {
  const f = fixture(context);
  f.save(f.catalog);
  assert.equal(f.run().status, 0);
  const userId = '00000000-0000-4000-8000-000000000001';
  f.database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 5, 6, 7, 1)').run(userId, 'subject', 'x@example.invalid', 'Player');
  f.database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL)').run(userId);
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
  f.database.prepare('INSERT INTO player_progress VALUES (?, 0, 0, 0, 1, NULL)').run(userId);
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
