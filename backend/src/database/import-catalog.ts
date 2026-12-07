import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openDatabase } from './database.ts';

type Recipe = { parent1: string; parent2: string };
type Species = {
  id: string;
  name_en: string;
  name_es: string;
  tier: number;
  type: string;
  aspect: string | null;
  base_hp: number;
  base_atk: number;
  base_spd: number;
  base_aim: number;
  image_path: string;
  recipes: Recipe[];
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

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function validateCatalog(value: unknown): Species[] {
  const catalog = object(value, 'Catalog');
  if (!Array.isArray(catalog.monsters) || catalog.monsters.length === 0) {
    throw new Error('Catalog monsters must be a nonempty array.');
  }

  const ids = new Set<string>();
  const species = catalog.monsters.map((entry: unknown, index: number): Species => {
    const item = object(entry, `Monster ${index + 1}`);
    const id = text(item.id, 'id', 64);
    if (ids.has(id)) throw new Error(`Duplicate species id: ${id}`);
    ids.add(id);
    const suppliedImagePath = text(item.image_path, `${id}.image_path`, 255);
    if (suppliedImagePath.startsWith('//') || suppliedImagePath.includes('\\') || suppliedImagePath.split('/').includes('..') || /[?#:]/.test(suppliedImagePath)) {
      throw new Error(`${id}.image_path must be a local frontend asset path.`);
    }
    const imagePath = suppliedImagePath.startsWith('/') ? suppliedImagePath : `/${suppliedImagePath}`;
    if (imagePath.length > 255) throw new Error(`${id}.image_path is too long.`);
    if (!Array.isArray(item.recipes)) throw new Error(`${id}.recipes must be an array.`);
    return {
      id,
      name_en: text(item.name_en, `${id}.name_en`, Number.MAX_SAFE_INTEGER),
      name_es: text(item.name_es, `${id}.name_es`, Number.MAX_SAFE_INTEGER),
      tier: integer(item.tier, `${id}.tier`, 1, 6),
      type: text(item.type, `${id}.type`, 64),
      aspect: item.aspect === null ? null : text(item.aspect, `${id}.aspect`, 64),
      base_hp: integer(item.base_hp, `${id}.base_hp`, 1),
      base_atk: integer(item.base_atk, `${id}.base_atk`, 0),
      base_spd: integer(item.base_spd, `${id}.base_spd`, 0),
      base_aim: integer(item.base_aim, `${id}.base_aim`, 0),
      image_path: imagePath,
      recipes: item.recipes.map((recipe: unknown, recipeIndex: number): Recipe => {
        const pair = object(recipe, `${id}.recipes[${recipeIndex}]`);
        return { parent1: text(pair.parent1, 'parent1', 64), parent2: text(pair.parent2, 'parent2', 64) };
      }),
    };
  });

  const pairs = new Set<string>();
  for (const monster of species) {
    for (const recipe of monster.recipes) {
      if (!ids.has(recipe.parent1) || !ids.has(recipe.parent2)) {
        throw new Error(`Recipe for ${monster.id} references an unknown parent.`);
      }
      if (recipe.parent1 === recipe.parent2) throw new Error(`Recipe for ${monster.id} has identical parents.`);
      const ordered = [recipe.parent1, recipe.parent2].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
      const key = JSON.stringify(ordered);
      if (pairs.has(key)) throw new Error(`Duplicate recipe pair: ${ordered.join(' + ')}`);
      pairs.add(key);
    }
  }
  return species;
}

function main(): void {
  const { values } = parseArgs({ options: {
    database: { type: 'string' },
    catalog: { type: 'string' },
    'replace-recipes': { type: 'boolean' },
  } });
  if (!values.database || !values.catalog || !values['replace-recipes']) {
    throw new Error('Provide --database, --catalog and --replace-recipes.');
  }
  const databasePath = resolve(values.database);
  if (!existsSync(databasePath)) throw new Error('The selected database does not exist.');
  const species = validateCatalog(JSON.parse(readFileSync(resolve(values.catalog), 'utf8')) as unknown);
  const database = openDatabase(databasePath, process.env.NODE_ENV);
  try {
    database.transaction(() => {
      const upsert = database.prepare(`INSERT INTO monster_species
        (id, name_en, name_es, tier, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path)
        VALUES (@id, @name_en, @name_es, @tier, @type, @aspect, @base_hp, @base_atk, @base_spd, @base_aim, @image_path)
        ON CONFLICT(id) DO UPDATE SET name_en=excluded.name_en, name_es=excluded.name_es,
          tier=excluded.tier, type=excluded.type, aspect=excluded.aspect, base_hp=excluded.base_hp,
          base_atk=excluded.base_atk, base_spd=excluded.base_spd, base_aim=excluded.base_aim, image_path=excluded.image_path`);
      const insertRecipe = database.prepare('INSERT INTO monster_recipes (input_a_species_id, input_b_species_id, result_species_id) VALUES (?, ?, ?)');
      for (const monster of species) {
        const { recipes, ...fields } = monster;
        upsert.run(fields);
      }
      database.prepare('DELETE FROM monster_recipes').run();
      for (const monster of species) {
        for (const recipe of monster.recipes) {
          const ordered = [recipe.parent1, recipe.parent2].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
          insertRecipe.run(ordered[0], ordered[1], monster.id);
        }
      }
    }).immediate();
    console.log(`Imported ${species.length} species and replaced recipes.`);
  } finally {
    database.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Catalog import failed.');
  process.exitCode = 1;
}
