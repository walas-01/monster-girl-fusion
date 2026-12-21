import type Database from 'better-sqlite3';
import { createPartyCombatant, simulateExpedition } from '../game/expeditions.ts';
import type { ExpeditionEnemySpecies } from '../game/expeditions.ts';








// ------------------------------------------------------------------------------------- GET all enemies from a difficulty

export function getExpeditionEnemies(database: Database.Database, difficulty: number) {  
  const enemies = database.prepare(`
    SELECT id AS speciesId, name_en AS nameEn, name_es AS nameEs,
      difficulty, type, aspect, image_path AS imagePath,
      base_hp AS baseHp, base_atk AS baseAtk, base_spd AS baseSpd, base_aim AS baseAim
    FROM enemy_species
    WHERE difficulty = ?
    ORDER BY id
  `).all(difficulty) as ExpeditionEnemySpecies[];

  if (enemies.length === 0) return { outcome: 'no_enemies' } as const;
  return { outcome: 'available', enemies } as const;
}




// ------------------------------------------------------------------------------------- GET to see if player can use an expedition difficulty

type ExpeditionProgress = {
  maxPartySize: number;
  highestExpeditionDifficulty: number;
};


export function getExpeditionProgress(database: Database.Database, userId: string) { 
  return database.prepare(`
    SELECT max_party_size AS maxPartySize,
      highest_expedition_difficulty AS highestExpeditionDifficulty
    FROM player_progress
    WHERE user_id = ?
  `).get(userId) as ExpeditionProgress | undefined;
}


// ------------------------------------------------------------------------------------- GET all party monsters from the database


type ExpeditionMonster = {
  id: string;
  speciesId: string;
  nameEn: string;
  nameEs: string;
  tier: number;
  type: string;
  aspect: string | null;
  imagePath: string;
  maxHp: number;
  atk: number;
  spd: number;
  aim: number;
  tiredUntil: number;
};


export function getExpeditionMonsters(database: Database.Database, userId: string, monsterIds: string[]) { 
  const findMonster = database.prepare(`
    SELECT monsters.id, monster_species.id AS speciesId,
      monster_species.name_en AS nameEn, monster_species.name_es AS nameEs,
      monster_species.tier, monster_species.type, monster_species.aspect,
      monster_species.image_path AS imagePath,
      monsters.max_hp AS maxHp, monsters.atk, monsters.spd, monsters.aim,
      monsters.tired_until AS tiredUntil
    FROM monsters
    INNER JOIN monster_species ON monster_species.id = monsters.species_id
    WHERE monsters.user_id = ? AND monsters.id = ?
  `);

  return monsterIds.map((id) => findMonster.get(userId, id) as ExpeditionMonster | undefined);
}




export function validateExpeditionTeam(
  database: Database.Database,
  userId: string,
  monsterIds: unknown,
  difficulty: unknown,
) {
  if (!Array.isArray(monsterIds) || monsterIds.length < 1 || monsterIds.length > 3) {
    return { outcome: 'invalid_input' } as const;
  }

  const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!monsterIds.every((id) => typeof id === 'string' && idPattern.test(id))) {
    return { outcome: 'invalid_input' } as const;
  }

  const ids = monsterIds as string[];
  if (new Set(ids.map((id) => id.toLowerCase())).size !== ids.length) {
    return { outcome: 'invalid_input' } as const;
  }
  if (typeof difficulty !== 'number' || !Number.isInteger(difficulty) || difficulty < 1 || difficulty > 4) {
    return { outcome: 'invalid_input' } as const;
  }

  const progress = getExpeditionProgress(database, userId);
  if (!progress) throw new Error('Player progress is missing.');
  if (ids.length > progress.maxPartySize) return { outcome: 'party_size_exceeded' } as const;
  if (difficulty > progress.highestExpeditionDifficulty) return { outcome: 'difficulty_locked' } as const;

  const selected = getExpeditionMonsters(database, userId, ids);
  const party: ExpeditionMonster[] = [];
  const now = Date.now();
  for (const monster of selected) {
    if (!monster) return { outcome: 'monster_unavailable' } as const;
    if (monster.tiredUntil > now) return { outcome: 'monster_unavailable' } as const;
    party.push(monster);
  }

  return { outcome: 'valid', party, difficulty } as const;
}



export function startExpedition( database: Database.Database, userId: string, monsterIds: unknown,  difficulty: unknown, random = Math.random,) {
  
  return database.transaction(() => {
    const team = validateExpeditionTeam(database, userId, monsterIds, difficulty);
    if (team.outcome !== 'valid') return team;

    const catalog = getExpeditionEnemies(database, team.difficulty);
    if (catalog.outcome === 'no_enemies') return catalog;

    const party = team.party.map((monster, position) => {
      const { tiredUntil, ...combatDetails } = monster;
      return createPartyCombatant(combatDetails, position);
    });
    const result = simulateExpedition(party, catalog.enemies, team.difficulty, random);
    if (result.outcome === 'round_limit') return result;

    const completedAt = Date.now();
    const update = database.prepare(`
      UPDATE monsters SET tired_until = ?
      WHERE id = ? AND user_id = ? AND tired_until <= ?
    `);
    const fatigue = team.party.map((monster) => {
      const tiredUntil = completedAt + 5 * 60 * 1000 * monster.tier;
      if (!Number.isSafeInteger(tiredUntil)) throw new Error('Fatigue deadline exceeds the supported range.');
      const updated = update.run(tiredUntil, monster.id, userId, completedAt);
      if (updated.changes !== 1) throw new Error('Unable to update expedition fatigue.');
      return { monsterId: monster.id, tiredUntil };
    });

    return { ...result, fatigue };
  }).immediate();
}
