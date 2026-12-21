import { applyHazardous, applyVampiric, applyVenomous, healAlly, readAspectDivisors, selectExtraAttackTarget } from './aspects.ts';
import type { AspectDivisors } from './aspects.ts';

type CombatDetails = {
  speciesId: string;
  nameEn: string;
  nameEs: string;
  type: string;
  aspect: string | null;
  imagePath: string;
  maxHp: number;
  atk: number;
  spd: number;
  aim: number;
};



export type Combatant = CombatDetails & {
  id: string;
  side: 'party' | 'enemy';
  position: number;
  tier: number;
  hp: number;
  paralysisCharges: number;
};

export function createPartyCombatant(monster: CombatDetails & { id: string; tier: number }, position: number): Combatant {
  return {
    ...monster,
    id: `monster:${monster.id}`,
    side: 'party',
    position,
    hp: monster.maxHp,
    paralysisCharges: 0,
  };
}

export function createEnemyCombatant(enemy: CombatDetails & { difficulty: number }, stage: number, position: number): Combatant {
  const { difficulty, ...details } = enemy;
  return {
    ...details,
    id: `enemy:${stage}:${position}`,
    side: 'enemy',
    position,
    tier: difficulty,
    hp: enemy.maxHp,
    paralysisCharges: 0,
  };
}


export type ExpeditionEnemySpecies = {
  speciesId: string;
  nameEn: string;
  nameEs: string;
  difficulty: number;
  type: string;
  aspect: string | null;
  imagePath: string;
  baseHp: number;
  baseAtk: number;
  baseSpd: number;
  baseAim: number;
};


export function createStage(stage: number, party: Combatant[], species: ExpeditionEnemySpecies[], random = Math.random) {
  if (species.length === 0) throw new Error('No enemy species are available.');

  const count = Math.min(3, Math.ceil(stage / 2));
  const enemies: Combatant[] = [];

  for (let position = 0; position < count; position++) {
    const selected = species[Math.floor(random() * species.length)]; // select random enemy from database (in that tier/difficulty)
    let aspect: string | null = null;

    if (selected.aspect !== null && random() < 1 / 3) { // --- 1/3 chances to have aspect
      aspect = selected.aspect;
    }

    const enemy = { // --- adjust stats based on stage (expedition progression)
      speciesId: selected.speciesId,
      nameEn: selected.nameEn,
      nameEs: selected.nameEs,
      difficulty: selected.difficulty,
      type: selected.type,
      aspect,
      imagePath: selected.imagePath,
      maxHp: Math.floor(selected.baseHp + stage * selected.baseHp * 0.1),
      atk: Math.floor(selected.baseAtk + stage * selected.baseAtk * 0.1),
      spd: Math.floor(selected.baseSpd + stage * selected.baseSpd * 0.1),
      aim: Math.floor(selected.baseAim + stage * selected.baseAim * 0.1),
    };
    enemies.push(createEnemyCombatant(enemy, stage, position));
  }

  return {
    number: stage,
    enemies,
    initialParty: party.map((monster) => ({ ...monster })),
    initialEnemies: enemies.map((enemy) => ({ ...enemy })),
  };
}

export function startRound(party: Combatant[], enemies: Combatant[]) {
  const livingParty = party.filter((monster) => monster.hp > 0);
  const livingEnemies = enemies.filter((enemy) => enemy.hp > 0);

  if (livingParty.length === 0) return { outcome: 'defeat' } as const;
  if (livingEnemies.length === 0) return { outcome: 'stage_won' } as const;

  const order = [...livingParty, ...livingEnemies];
  order.sort((first, second) => {
    if (first.spd !== second.spd) return second.spd - first.spd;
    if (first.side !== second.side) return first.side === 'party' ? -1 : 1;
    return first.position - second.position;
  });

  return { outcome: 'ongoing', order } as const;
}



export function selectTarget(team: Combatant[], random = Math.random): Combatant | undefined {
  const living = team.filter((combatant) => combatant.hp > 0);
  living.sort((first, second) => first.position - second.position);

  if (living.length === 0) return undefined;
  if (living.length === 1) return living[0];

  const roll = random();
  if (living.length === 2) {
    if (roll < 0.7) return living[0];
    return living[1];
  }

  if (roll < 0.5) return living[0];
  if (roll < 0.85) return living[1];
  return living[2];
}



export function attackHits(attacker: Combatant, random = Math.random): boolean {
  const hitChance = 0.7 + Math.min(attacker.aim, 10) * 0.025;
  return random() < hitChance;
}



export function calculateAttackDamage(attacker: Combatant, target: Combatant): number {
  const weaknesses: Record<string, string> = {
    synthetic: 'quills',
    quills: 'fur',
    fur: 'scales',
    scales: 'slime',
    slime: 'feathers',
    feathers: 'synthetic',
  };
  const attackerType = attacker.type === 'feather' ? 'feathers' : attacker.type;
  const targetType = target.type === 'feather' ? 'feathers' : target.type;

  if (weaknesses[attackerType] === targetType) return attacker.atk * 2;
  return attacker.atk;
}



export function attack(attacker: Combatant, target: Combatant, random = Math.random, guaranteed = false) {
  if (attacker.hp <= 0 || target.hp <= 0) return undefined;

  const hit = guaranteed || attackHits(attacker, random);
  let damage = 0;
  if (hit) {
    damage = Math.min(target.hp, calculateAttackDamage(attacker, target));
    target.hp -= damage;
  }

  return {
    type: 'attack',
    attackerId: attacker.id,
    targetId: target.id,
    hit,
    damage,
    targetHp: target.hp,
    targetMaxHp: target.maxHp,
    targetParalysisCharges: target.paralysisCharges,
    targetDefeated: target.hp <= 0,
  } as const;
}



export function playBasicRound(party: Combatant[], enemies: Combatant[], round: number, random = Math.random, divisors: AspectDivisors = readAspectDivisors()) { //* ------------- ROUND
  const start = startRound(party, enemies);
  if (start.outcome !== 'ongoing') return start;

  const events: Array<
    | { type: 'round_start'; round: number; order: string[] }
    | (NonNullable<ReturnType<typeof attack>> & { round: number; aspect?: 'aggressive' | 'big' })
    | (NonNullable<ReturnType<typeof healAlly>> & { round: number })
    | (NonNullable<ReturnType<typeof applyHazardous>> & { round: number })
    | (NonNullable<ReturnType<typeof applyVenomous>> & { round: number })
    | (NonNullable<ReturnType<typeof applyVampiric>> & { round: number })
    | { type: 'paralysis_skip'; round: number; actorId: string; hp: number; maxHp: number; paralysisCharges: number; defeated: false }
    | { type: 'defeat'; round: number; combatantId: string }
  > = [{ type: 'round_start', round, order: start.order.map((combatant) => combatant.id) }];

  function resolveAttack(attacker: Combatant, target: Combatant, aspect?: 'aggressive' | 'big') {
    const result = attack(attacker, target, random, aspect !== undefined);
    if (!result) return undefined;
    if (aspect) {
      events.push({ ...result, round, aspect });
    } else {
      events.push({ ...result, round });
    }
    if (result.targetDefeated) {
      events.push({ type: 'defeat', round, combatantId: target.id });
    }
    if (result.damage > 0) {
      const counter = applyHazardous(target, attacker, calculateAttackDamage(target, attacker), divisors, random);
      if (counter) {
        events.push({ ...counter, round });
        if (counter.targetDefeated) events.push({ type: 'defeat', round, combatantId: attacker.id });
      }
    }
    return result;
  }

  for (const attacker of start.order) {
    if (attacker.hp <= 0) continue;

    const opponents = attacker.side === 'party' ? enemies : party;
    if (!opponents.some((opponent) => opponent.hp > 0)) continue;
    if (attacker.paralysisCharges > 0) {
      attacker.paralysisCharges -= 1;
      events.push({
        type: 'paralysis_skip', round, actorId: attacker.id,
        hp: attacker.hp, maxHp: attacker.maxHp,
        paralysisCharges: attacker.paralysisCharges, defeated: false,
      });
      continue;
    }
    const allies = attacker.side === 'party' ? party : enemies;
    const healing = healAlly(attacker, allies, divisors, random);
    if (healing) {
      events.push({ ...healing, round });
      continue;
    }
    const target = selectTarget(opponents, random);
    if (!target) continue;

    const result = resolveAttack(attacker, target);
    if (!result) continue;
    if (result.hit && attacker.hp > 0) {
      const venom = applyVenomous(attacker, target, divisors, random);
      if (venom) events.push({ ...venom, round });
      const vampiric = applyVampiric(attacker, divisors, random);
      if (vampiric) events.push({ ...vampiric, round });
      const extra = selectExtraAttackTarget(attacker, target, opponents, divisors, random);
      if (extra) resolveAttack(attacker, extra.target, extra.aspect);
    }
  }

  return { outcome: 'played', events } as const;
}




export function playBasicStage(party: Combatant[], enemies: Combatant[], random = Math.random, divisors: AspectDivisors = readAspectDivisors()) { //* ------------- STAGE / ENCOUNTER
  const events: Extract<ReturnType<typeof playBasicRound>, { outcome: 'played' }>['events'] = [];

  for (let round = 1; round <= 50; round++) {
    const result = playBasicRound(party, enemies, round, random, divisors);
    if (result.outcome !== 'played') return { outcome: result.outcome, events } as const;
    events.push(...result.events);
  }

  const result = startRound(party, enemies);
  if (result.outcome !== 'ongoing') return { outcome: result.outcome, events } as const;
  return { outcome: 'round_limit' } as const;
}






export function simulateExpedition( party: Combatant[],species: ExpeditionEnemySpecies[], difficulty: number, random = Math.random, divisors: AspectDivisors = readAspectDivisors()) {
  const combatParty = party.map((monster) => ({ ...monster }));
  const initialParty = combatParty.map((monster) => ({ ...monster }));
  const stages: Array<{
    number: number;
    initialParty: Combatant[];
    initialEnemies: Combatant[];
    finalParty: Combatant[];
    finalEnemies: Combatant[];
    outcome: 'stage_won' | 'defeat';
    events: Extract<ReturnType<typeof playBasicRound>, { outcome: 'played' }>['events'];
  }> = [];

  for (let number = 1; number <= 30; number++) {
    const stage = createStage(number, combatParty, species, random);
    const result = playBasicStage(combatParty, stage.enemies, random, divisors);
    if (result.outcome === 'round_limit') return { outcome: 'round_limit', stage: number } as const;

    stages.push({
      number,
      initialParty: stage.initialParty,
      initialEnemies: stage.initialEnemies,
      finalParty: combatParty.map((monster) => ({ ...monster })),
      finalEnemies: stage.enemies.map((enemy) => ({ ...enemy })),
      outcome: result.outcome,
      events: result.events,
    });

    if (result.outcome === 'defeat') {
      return { outcome: 'completed', difficulty, stagesReached: number, victory: false, party: initialParty, stages } as const;
    }
  }

  return { outcome: 'completed', difficulty, stagesReached: 30, victory: true, party: initialParty, stages } as const;
}
