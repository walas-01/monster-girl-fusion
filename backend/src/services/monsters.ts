import type Database from 'better-sqlite3';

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





export function getMonsterDetail(database: Database.Database, userId: string, monsterId: string) { // ------------------ GET monster details
  const monster = database.prepare(`
    SELECT monsters.id, monster_species.id AS speciesId,
      monster_species.name_en AS nameEn, monster_species.name_es AS nameEs,
      monster_species.tier, monster_species.type, monster_species.image_path AS imagePath,
      monsters.max_hp AS maxHp, monsters.atk, monsters.spd, monsters.aim
    FROM monsters
    INNER JOIN monster_species ON monster_species.id = monsters.species_id
    WHERE monsters.id = ? AND monsters.user_id = ?
  `).get(monsterId, userId) as Monster | undefined;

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
