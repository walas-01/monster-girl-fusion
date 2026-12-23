import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { createMonster } from './monsters.ts';

type EggErrorCode = 'USER_NOT_FOUND' | 'EGG_NOT_FOUND' | 'CATALOG_UNAVAILABLE' | 'NOT_READY' | 'MONSTER_CAPACITY_FULL' | 'NO_ELIGIBLE_SPECIES';

export class EggError extends Error {
  readonly code: EggErrorCode;

  constructor(code: EggErrorCode) {
    super(code);
    this.name = 'EggError';
    this.code = code;
  }
}

type Progress = { monster_capacity_level: number; egg_capacity_level: number; incubation_speed_level: number };
type EggType = { tier: number; minutes_0: number; minutes_1: number; minutes_2: number; minutes_3: number; minutes_4: number; minutes_5: number };
type OwnedEgg = { tier: number; ready_at: number };
type Resources = { crystals: number; mushrooms: number; souls: number };

function getProgress(database: Database.Database, userId: string): Progress {
  const progress = database.prepare(`SELECT monster_capacity_level, egg_capacity_level, incubation_speed_level
    FROM player_progress WHERE user_id = ?`).get(userId) as Progress | undefined;
  if (!progress) throw new Error('Player progress is missing.');
  return progress;
}

function capacity(base: number, perLevel: number, level: number): number {
  const value = base + perLevel * level;
  if (!Number.isSafeInteger(value)) throw new Error('Player capacity exceeds the supported range.');
  return value;
}

function requireEggTypes(database: Database.Database): EggType[] {
  const types = database.prepare('SELECT tier, minutes_0, minutes_1, minutes_2, minutes_3, minutes_4, minutes_5 FROM egg_types ORDER BY tier').all() as EggType[];
  if (types.length !== 4 || types.some((type, index) => type.tier !== index + 1)) {
    throw new EggError('CATALOG_UNAVAILABLE');
  }
  return types;
}

function getOwnedEgg(database: Database.Database, userId: string, eggId: string): OwnedEgg {
  const egg = database.prepare('SELECT tier, ready_at FROM eggs WHERE id = ? AND user_id = ?').get(eggId, userId) as OwnedEgg | undefined;
  if (!egg) throw new EggError('EGG_NOT_FOUND');
  return egg;
}

function availableEggSlots(database: Database.Database, userId: string, progress: Progress): number {
  const eggCount = database.prepare('SELECT count(*) FROM eggs WHERE user_id = ?').pluck().get(userId) as number;
  return Math.max(0, capacity(4, 3, progress.egg_capacity_level) - eggCount);
}

function insertEggs(database: Database.Database, userId: string, types: EggType[], progress: Progress, now: number): void {
  const level = Math.min(progress.incubation_speed_level, 5);
  const insert = database.prepare('INSERT INTO eggs (id, user_id, tier, created_at, ready_at) VALUES (?, ?, ?, ?, ?)');
  for (const type of types) {
    const minutes = [type.minutes_0, type.minutes_1, type.minutes_2, type.minutes_3, type.minutes_4, type.minutes_5][level];
    const readyAt = now + minutes * 60_000;
    if (!Number.isSafeInteger(readyAt)) throw new Error('Egg ready time exceeds the supported range.');
    const inserted = insert.run(randomUUID(), userId, type.tier, now, readyAt);
    if (inserted.changes !== 1) throw new Error('Egg creation failed.');
  }
}

// Called inside the expedition transaction; all rewards and fatigue commit together.
export function grantExpeditionEggs(database: Database.Database, userId: string, tier: number, obtained: number, now: number): number {
  if (obtained === 0) return 0;
  const progress = getProgress(database, userId);
  const received = Math.min(obtained, availableEggSlots(database, userId, progress));
  if (received === 0) return 0;
  const type = requireEggTypes(database).find((entry) => entry.tier === tier);
  if (!type) throw new EggError('CATALOG_UNAVAILABLE');
  insertEggs(database, userId, Array.from({ length: received }, () => type), progress, now);
  return received;
}

export function grantTestEggs(database: Database.Database, username: string): number {
  return database.transaction(() => {
    const user = database.prepare('SELECT id FROM users WHERE username = ?').get(username) as { id: string } | undefined;
    if (!user) throw new EggError('USER_NOT_FOUND');
    const progress = getProgress(database, user.id);
    const types = requireEggTypes(database);
    const available = availableEggSlots(database, user.id, progress);
    const count = Math.min(available, types.length);
    const now = Date.now();
    insertEggs(database, user.id, types.slice(0, count), progress, now);
    return count;
  }).immediate();
}

export function getPlayerEggs(database: Database.Database, userId: string) {
  const progress = getProgress(database, userId);
  requireEggTypes(database);

  const eggs = database.prepare(`SELECT eggs.id, eggs.tier, egg_types.image_path AS imagePath,
    eggs.created_at AS createdAt, eggs.ready_at AS readyAt
    FROM eggs LEFT JOIN egg_types ON egg_types.tier = eggs.tier
    WHERE eggs.user_id = ? ORDER BY eggs.created_at, eggs.id`).all(userId) as { id: string; tier: number; imagePath: string | null; createdAt: number; readyAt: number }[];

  if (eggs.some(egg => egg.imagePath === null)) throw new EggError('CATALOG_UNAVAILABLE');

  return { eggs, capacity: capacity(4, 3, progress.egg_capacity_level), serverTime: Date.now() };
}

export function hatchEgg(database: Database.Database, userId: string, eggId: string) {
  return database.transaction(() => {
    const egg = getOwnedEgg(database, userId, eggId);
    requireEggTypes(database);

    if (egg.ready_at > Date.now()) throw new EggError('NOT_READY');

    const progress = getProgress(database, userId);
    const count = database.prepare('SELECT count(*) FROM monsters WHERE user_id = ?').pluck().get(userId) as number;

    if (count >= capacity(8, 5, progress.monster_capacity_level)) throw new EggError('MONSTER_CAPACITY_FULL');

    const species = database.prepare(`SELECT id FROM monster_species WHERE tier = ?
      AND NOT EXISTS (SELECT 1 FROM monster_recipes WHERE result_species_id = monster_species.id)
      ORDER BY id`).all(egg.tier) as { id: string }[];

    if (species.length === 0) throw new EggError('NO_ELIGIBLE_SPECIES');

    const selected = species[Math.floor(Math.random() * species.length)];
    const deleted = database.prepare('DELETE FROM eggs WHERE id = ? AND user_id = ?').run(eggId, userId);

    if (deleted.changes !== 1) throw new Error('Egg consumption failed.');

    return createMonster(database, userId, selected.id);
  }).immediate();
}

export function discardEgg(database: Database.Database, userId: string, eggId: string): Resources {

  return database.transaction(() => {
    const egg = getOwnedEgg(database, userId, eggId);
    requireEggTypes(database);
    const multiplier = egg.tier * (egg.ready_at <= Date.now() ? 2 : 1);
    const rewards = {
      crystals: Math.floor(Math.random() * 4) * multiplier,
      mushrooms: Math.floor(Math.random() * 4) * multiplier,
      souls: Math.floor(Math.random() * 4) * multiplier,
    };

    const current = database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(userId) as Resources | undefined;

    if (!current) throw new Error('Player account is missing.');

    for (const resource of ['crystals', 'mushrooms', 'souls'] as const) {
      if (!Number.isSafeInteger(current[resource] + rewards[resource])) throw new Error('Player resources exceed the supported range.');
    }

    const deleted = database.prepare('DELETE FROM eggs WHERE id = ? AND user_id = ?').run(eggId, userId);

    if (deleted.changes !== 1) throw new Error('Egg discard failed.');

    const updated = database.prepare('UPDATE users SET crystals = ?, mushrooms = ?, souls = ? WHERE id = ?')
      .run(current.crystals + rewards.crystals, current.mushrooms + rewards.mushrooms, current.souls + rewards.souls, userId);

    if (updated.changes !== 1) throw new Error('Player resource update failed.');
    
    return rewards;
  }).immediate();
}
