import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openDatabase } from './database.ts';

type Enemy = {
  id: string;
  name_en: string;
  name_es: string;
  difficulty: number;
  type: string;
  aspect: string | null;
  base_hp: number;
  base_atk: number;
  base_spd: number;
  base_aim: number;
  image_path: string;
};

function text(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
    throw new Error(`${field} must be a nonempty string of at most ${maxLength} characters.`);
  }
  return value;
}

function integer(value: unknown, field: string, minimum: number, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${field} must be an integer between ${minimum} and ${maximum}.`);
  }
  return value;
}

function validateCatalog(value: unknown): Enemy[] {
  if (!value || typeof value !== 'object' || !('enemies' in value) || !Array.isArray(value.enemies) || value.enemies.length === 0) {
    throw new Error('Catalog enemies must be a nonempty array.');
  }
  const ids = new Set<string>();
  return value.enemies.map((entry: unknown, index: number): Enemy => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Enemy ${index + 1} must be an object.`);
    const item = entry as Record<string, unknown>;
    const id = text(item.id, 'id', 64);
    if (ids.has(id)) throw new Error(`Duplicate enemy id: ${id}`);
    ids.add(id);
    const suppliedImagePath = text(item.image_path, `${id}.image_path`, 255);
    if (suppliedImagePath.startsWith('//') || suppliedImagePath.includes('\\') || suppliedImagePath.split('/').includes('..') || /[?#:]/.test(suppliedImagePath)) {
      throw new Error(`${id}.image_path must be a local frontend asset path.`);
    }
    const imagePath = suppliedImagePath.startsWith('/') ? suppliedImagePath : `/${suppliedImagePath}`;
    if (imagePath.length > 255) throw new Error(`${id}.image_path is too long.`);
    return {
      id,
      name_en: text(item.name_en, `${id}.name_en`, Number.MAX_SAFE_INTEGER),
      name_es: text(item.name_es, `${id}.name_es`, Number.MAX_SAFE_INTEGER),
      difficulty: integer(item.tier, `${id}.tier`, 1, 4),
      type: text(item.type, `${id}.type`, 64),
      aspect: item.aspect === null ? null : text(item.aspect, `${id}.aspect`, 64),
      base_hp: integer(item.base_hp, `${id}.base_hp`, 1),
      base_atk: integer(item.base_atk, `${id}.base_atk`, 0),
      base_spd: integer(item.base_spd, `${id}.base_spd`, 0),
      base_aim: integer(item.base_aim, `${id}.base_aim`, 0),
      image_path: imagePath,
    };
  });
}

function main(): void {
  const { values } = parseArgs({ options: {
    database: { type: 'string' },
    catalog: { type: 'string' },
    'replace-enemies': { type: 'boolean' },
  } });
  if (!values.database || !values.catalog || !values['replace-enemies']) {
    throw new Error('Provide --database, --catalog and --replace-enemies. Omitted enemies will be deleted.');
  }
  const databasePath = resolve(values.database);
  if (!existsSync(databasePath)) throw new Error('The selected database does not exist.');
  const enemies = validateCatalog(JSON.parse(readFileSync(resolve(values.catalog), 'utf8')) as unknown);
  const database = openDatabase(databasePath, process.env.NODE_ENV);
  try {
    database.transaction(() => {
      const upsert = database.prepare(`INSERT INTO enemy_species
        (id, name_en, name_es, difficulty, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path)
        VALUES (@id, @name_en, @name_es, @difficulty, @type, @aspect, @base_hp, @base_atk, @base_spd, @base_aim, @image_path)
        ON CONFLICT(id) DO UPDATE SET name_en=excluded.name_en, name_es=excluded.name_es,
          difficulty=excluded.difficulty, type=excluded.type, aspect=excluded.aspect, base_hp=excluded.base_hp,
          base_atk=excluded.base_atk, base_spd=excluded.base_spd, base_aim=excluded.base_aim, image_path=excluded.image_path`);
      for (const enemy of enemies) {
        if (upsert.run(enemy).changes !== 1) throw new Error(`Could not save enemy: ${enemy.id}`);
      }
      const ids = new Set(enemies.map(enemy => enemy.id));
      const existing = database.prepare('SELECT id FROM enemy_species').all() as { id: string }[];
      const remove = database.prepare('DELETE FROM enemy_species WHERE id = ?');
      for (const enemy of existing) {
        if (!ids.has(enemy.id) && remove.run(enemy.id).changes !== 1) throw new Error(`Could not remove enemy: ${enemy.id}`);
      }
    }).immediate();
    console.log(`Imported ${enemies.length} enemies; omitted enemies were removed.`);
  } finally {
    database.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Enemy catalog import failed.');
  process.exitCode = 1;
}
