import type Database from 'better-sqlite3';

type PlayerSummaryRow = {
  crystals: number;
  mushrooms: number;
  souls: number;
  monsterCount: number;
};


// [GET] --------------------------

export function getPlayerSummary(database: Database.Database, userId: string) {
  const row = database.prepare(`
    SELECT users.crystals, users.mushrooms, users.souls,
      (SELECT COUNT(*) FROM monsters WHERE monsters.user_id = users.id) AS monsterCount
    FROM users
    INNER JOIN player_progress ON player_progress.user_id = users.id
    WHERE users.id = ?
  `).get(userId) as PlayerSummaryRow | undefined;

  if (!row) {
    throw new Error('Account or progress is missing.');
  }

  return {
    resources: { crystals: row.crystals, mushrooms: row.mushrooms, souls: row.souls },
    monsterCount: row.monsterCount,
  };
}

export function getPlayerMonsters(database: Database.Database, userId: string) {
  return database.prepare(`
    SELECT monsters.id, monster_species.id AS speciesId,
      monster_species.name_en AS nameEn, monster_species.name_es AS nameEs,
      monster_species.tier, monster_species.type, monster_species.image_path AS imagePath,
      monsters.max_hp AS maxHp, monsters.atk, monsters.spd, monsters.aim
    FROM monsters
    INNER JOIN monster_species ON monster_species.id = monsters.species_id
    WHERE monsters.user_id = ?
    ORDER BY monsters.created_at, monsters.id
  `).all(userId);
}
