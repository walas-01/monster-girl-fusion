import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { getMonsterResource } from '../game/monsters.ts';

type Monster = {
  id: string;
  speciesId: string;
  nameEn: string;
  nameEs: string;
  tier: number;
  type: string;
  imagePath: string;
  maxHp: number;
  atk: number;
  spd: number;
  aim: number;
};

type Species = { nameEn: string; nameEs: string; tier: number; type: string; imagePath: string };
type ParentRow = {
  firstNameEn: string; firstNameEs: string; firstTier: number; firstType: string; firstImagePath: string;
  secondNameEn: string; secondNameEs: string; secondTier: number; secondType: string; secondImagePath: string;
};

type BaseStats = { base_hp: number; base_atk: number; base_spd: number; base_aim: number };




  // ----[ POST ]----------------------------------------------------------- 

export function createMonster(database: Database.Database, userId: string, speciesId: string): Monster { // ------------- POST new mosnter to user
  const species = database.prepare('SELECT base_hp, base_atk, base_spd, base_aim FROM monster_species WHERE id = ?')
    .get(speciesId) as BaseStats | undefined;
  if (!species) throw new Error('Monster species is missing.');

  function rollStat(minimum: number, maximum: number): number {
    if (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum)) {
      throw new Error('Monster statistic exceeds the supported range.');
    }
    return minimum + Math.floor(Math.random() * (maximum - minimum + 1));
  }

  function rollPercentageStat(base: number): number {
    const variation = Math.floor(base / 10);
    return rollStat(base - variation, base + variation);
  }

  const id = randomUUID();
  database.prepare(`INSERT INTO monsters (id, user_id, species_id, max_hp, atk, spd, aim, tired_until, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`)
    .run(id, userId, speciesId,
      rollPercentageStat(species.base_hp),
      rollPercentageStat(species.base_atk),
      rollPercentageStat(species.base_spd),
      rollStat(Math.max(0, species.base_aim - 1), species.base_aim + 1),
      Date.now());
  const monster = getOwnedMonster(database, userId, id);
  if (!monster) throw new Error('Created monster is missing.');
  return monster;
}





export function fuseMonsters(database: Database.Database, userId: string, firstId: string, secondId: string) { // ------------- POST fuse monster
  return database.transaction(() => {
    const findMonster = database.prepare('SELECT species_id FROM monsters WHERE id = ? AND user_id = ?');
    const first = findMonster.get(firstId, userId) as { species_id: string } | undefined;
    const second = findMonster.get(secondId, userId) as { species_id: string } | undefined;
    if (!first || !second) return { outcome: 'not_found' as const };
    if (first.species_id === second.species_id) return { outcome: 'same_species' as const };

    const recipe = database.prepare(`SELECT result_species_id FROM monster_recipes
      WHERE (input_a_species_id = ? AND input_b_species_id = ?)
         OR (input_a_species_id = ? AND input_b_species_id = ?)`)
      .get(first.species_id, second.species_id, second.species_id, first.species_id) as { result_species_id: string } | undefined;
    if (!recipe) return { outcome: 'no_recipe' as const };

    const removeMonster = database.prepare('DELETE FROM monsters WHERE id = ? AND user_id = ?');
    if (removeMonster.run(firstId, userId).changes !== 1 || removeMonster.run(secondId, userId).changes !== 1) {
      throw new Error('Monster consumption failed.');
    }
    const monster = createMonster(database, userId, recipe.result_species_id);
    return { outcome: 'success' as const, monster };
  }).immediate();
}

export function releaseMonster(database: Database.Database, userId: string, monsterId: string) { // ------------- POST release monster by ID
  return database.transaction(() => {
    const monster = database.prepare(`SELECT monster_species.type, monster_species.tier
      FROM monsters INNER JOIN monster_species ON monster_species.id = monsters.species_id
      WHERE monsters.id = ? AND monsters.user_id = ?`).get(monsterId, userId) as { type: string; tier: number } | undefined;
    if (!monster) return { outcome: 'not_found' as const };

    const resource = getMonsterResource(monster.type);
    if (!resource) return { outcome: 'type_unavailable' as const };
    const amount = 5 * monster.tier + Math.floor(Math.random() * 5) - 2;
    
    const balances = database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?')
      .get(userId) as { crystals: number; mushrooms: number; souls: number } | undefined;
    if (!balances) throw new Error('Player account is missing.');
    if (!Number.isSafeInteger(balances[resource] + amount)) throw new Error('Player resources exceed the supported range.');
    balances[resource] += amount;

    const deleted = database.prepare('DELETE FROM monsters WHERE id = ? AND user_id = ?').run(monsterId, userId);
    if (deleted.changes !== 1) throw new Error('Monster release failed.');
    const updated = database.prepare('UPDATE users SET crystals = ?, mushrooms = ?, souls = ? WHERE id = ?')
      .run(balances.crystals, balances.mushrooms, balances.souls, userId);
    if (updated.changes !== 1) throw new Error('Player resource update failed.');
    return { outcome: 'success' as const, resource, amount };
  }).immediate();
}




// ----[ GET ]----------------------------------------------------------- 

function getOwnedMonster(database: Database.Database, userId: string, monsterId: string): Monster | undefined {// ------------- GET all my monsters
  return database.prepare(`
    SELECT monsters.id, monster_species.id AS speciesId,
      monster_species.name_en AS nameEn, monster_species.name_es AS nameEs,
      monster_species.tier, monster_species.type, monster_species.image_path AS imagePath,
      monsters.max_hp AS maxHp, monsters.atk, monsters.spd, monsters.aim
    FROM monsters
    INNER JOIN monster_species ON monster_species.id = monsters.species_id
    WHERE monsters.id = ? AND monsters.user_id = ?
  `).get(monsterId, userId) as Monster | undefined;
}

export function getMonsterDetail(database: Database.Database, userId: string, monsterId: string) { // ------------- GET monster details
  const monster = getOwnedMonster(database, userId, monsterId);

  if (!monster) return null;

  const parents = database.prepare(`
    SELECT first.name_en AS firstNameEn, first.name_es AS firstNameEs,
      first.tier AS firstTier, first.type AS firstType, first.image_path AS firstImagePath,
      second.name_en AS secondNameEn, second.name_es AS secondNameEs,
      second.tier AS secondTier, second.type AS secondType, second.image_path AS secondImagePath
    FROM monster_recipes AS recipes
    INNER JOIN monster_species AS first ON first.id = recipes.input_a_species_id
    INNER JOIN monster_species AS second ON second.id = recipes.input_b_species_id
    WHERE recipes.result_species_id = ?
    ORDER BY recipes.input_a_species_id, recipes.input_b_species_id
  `).all(monster.speciesId) as ParentRow[];

  const obtainedFrom = parents.map(row => ({
    parent1: { nameEn: row.firstNameEn, nameEs: row.firstNameEs, tier: row.firstTier, type: row.firstType, imagePath: row.firstImagePath },
    parent2: { nameEn: row.secondNameEn, nameEs: row.secondNameEs, tier: row.secondTier, type: row.secondType, imagePath: row.secondImagePath },
  }));

  const results = database.prepare(`
    SELECT result.name_en AS nameEn, result.name_es AS nameEs,
      result.tier, result.type, result.image_path AS imagePath
    FROM monster_recipes AS recipes
    INNER JOIN monster_species AS result ON result.id = recipes.result_species_id
    WHERE recipes.input_a_species_id = ? OR recipes.input_b_species_id = ?
    ORDER BY recipes.input_a_species_id, recipes.input_b_species_id
  `).all(monster.speciesId, monster.speciesId) as Species[];

  return { monster, obtainedFrom, canFuseInto: results.map(result => ({ result })) };
}
