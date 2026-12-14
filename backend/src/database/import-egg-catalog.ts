import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openDatabase } from './database.ts';

type EggType = { tier: number; imagePath: string; minutes: number[] };
const maxMinutes = 150119987579;

function validateCatalog(value: unknown): EggType[] {
  if (!value || typeof value !== 'object' || !('eggs' in value) || !Array.isArray(value.eggs) || value.eggs.length !== 4) {
    throw new Error('Egg catalog must contain exactly four egg types.');
  }

  const tiers = new Set<number>();
  return value.eggs.map((entry: unknown): EggType => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Egg type must be an object.');
    const egg = entry as Record<string, unknown>;
    if (typeof egg.tier !== 'number' || !Number.isInteger(egg.tier) || egg.tier < 1 || egg.tier > 4 || tiers.has(egg.tier)) {
      throw new Error('Egg tiers must be unique integers from 1 to 4.');
    }
    tiers.add(egg.tier);
    if (typeof egg.image_path !== 'string' || egg.image_path.trim().length === 0 || egg.image_path.length > 255 ||
      egg.image_path.startsWith('//') || egg.image_path.includes('\\') || egg.image_path.split('/').includes('..') || /[?#:]/.test(egg.image_path)) {
      throw new Error(`Egg tier ${egg.tier} requires a local image path.`);
    }
    const imagePath = egg.image_path.startsWith('/') ? egg.image_path : `/${egg.image_path}`;
    if (imagePath.length > 255) throw new Error(`Egg tier ${egg.tier} image path is too long.`);
    if (!Array.isArray(egg.incubation_minutes) || egg.incubation_minutes.length !== 6 ||
      !egg.incubation_minutes.every((minutes: unknown): boolean => typeof minutes === 'number' && Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= maxMinutes)) {
      throw new Error(`Egg tier ${egg.tier} requires six positive incubation times in range.`);
    }
    return { tier: egg.tier, imagePath, minutes: egg.incubation_minutes as number[] };
  });
}

function main(): void {
  const { values } = parseArgs({ options: { database: { type: 'string' }, catalog: { type: 'string' } } });
  if (!values.database || !values.catalog) throw new Error('Provide --database and --catalog.');
  const databasePath = resolve(values.database);
  if (!existsSync(databasePath)) throw new Error('The selected database does not exist.');
  const eggs = validateCatalog(JSON.parse(readFileSync(resolve(values.catalog), 'utf8')) as unknown);
  const database = openDatabase(databasePath, process.env.NODE_ENV);
  try {
    database.transaction(() => {
      const upsert = database.prepare(`INSERT INTO egg_types
        (tier, image_path, minutes_0, minutes_1, minutes_2, minutes_3, minutes_4, minutes_5)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tier) DO UPDATE SET image_path=excluded.image_path,
          minutes_0=excluded.minutes_0, minutes_1=excluded.minutes_1, minutes_2=excluded.minutes_2,
          minutes_3=excluded.minutes_3, minutes_4=excluded.minutes_4, minutes_5=excluded.minutes_5`);
      for (const egg of eggs) {
        upsert.run(egg.tier, egg.imagePath, ...egg.minutes);
      }
    }).immediate();
    console.log(`Imported ${eggs.length} egg types.`);
  } finally {
    database.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Egg catalog import failed.');
  process.exitCode = 1;
}
