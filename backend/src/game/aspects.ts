import { readFileSync } from 'node:fs';
import type { Combatant } from './expeditions.ts';

type CombatAspect = 'hazardous' | 'healer' | 'aggressive' | 'venomous' | 'big' | 'vampiric';
export type AspectDivisors = Record<CombatAspect | 'motherly', number>;


// ---- read json config

export function readAspectDivisors(path: string | URL = new URL('../../aspect-config.json', import.meta.url)): AspectDivisors {
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Aspect configuration must be an object.');
  }

  const config = value as Record<string, unknown>;
  const names = ['hazardous', 'healer', 'aggressive', 'venomous', 'big', 'vampiric', 'motherly'] as const;
  for (const name of names) {
    const divisor = config[name];
    if (typeof divisor !== 'number' || !Number.isFinite(divisor) || divisor <= 0) {
      throw new Error(`Aspect divisor ${name} must be a positive finite number.`);
    }
  }

  return config as AspectDivisors;
}



// ---- calculates if aspect triggers

export function aspectActivates(aim: number, aspect: CombatAspect, divisors: AspectDivisors, random = Math.random): boolean {
  return random() < Math.min(aim / divisors[aspect], 1);
}






// ------- [ ASPECTS ] ----------------------------------------------------------------------------------------------------------- 



export function healAlly(healer: Combatant, team: Combatant[], divisors: AspectDivisors, random = Math.random) {
  if (healer.aspect !== 'healer') return undefined;

  const eligible = team.filter((ally) => ally.id !== healer.id && ally.hp > 0 && ally.hp < ally.maxHp);
  eligible.sort((first, second) => first.position - second.position);
  if (eligible.length === 0) return undefined;
  if (!aspectActivates(healer.aim, 'healer', divisors, random)) return undefined;

  let target = eligible[0];
  if (eligible.length === 2 && random() >= 0.7) target = eligible[1];
  const healing = Math.ceil((target.maxHp - target.hp) * 0.2);
  target.hp = Math.min(target.maxHp, target.hp + healing);

  return {
    type: 'aspect', aspect: 'healer', actorId: healer.id, targetId: target.id,
    healing, targetHp: target.hp, targetMaxHp: target.maxHp,
    targetParalysisCharges: target.paralysisCharges, targetDefeated: false,
  } as const;
}



export function applyHazardous( defender: Combatant, attacker: Combatant,counterDamage: number,divisors: AspectDivisors,random = Math.random,) {
  if (defender.aspect !== 'hazardous') return undefined;
  if (!aspectActivates(defender.aim, 'hazardous', divisors, random)) return undefined;

  const damage = Math.min(attacker.hp, counterDamage);

  // apply damage to attacker
  attacker.hp -= damage;

  return {
    type: 'aspect', aspect: 'hazardous', actorId: defender.id, targetId: attacker.id,
    damage, targetHp: attacker.hp, targetMaxHp: attacker.maxHp,
    targetParalysisCharges: attacker.paralysisCharges, targetDefeated: attacker.hp <= 0,
  } as const;
}

export function selectExtraAttackTarget(
  attacker: Combatant,
  originalTarget: Combatant,
  opponents: Combatant[],
  divisors: AspectDivisors,
  random = Math.random,
) {
  if (attacker.hp <= 0) return undefined;

  if (attacker.aspect === 'aggressive') {
    if (originalTarget.hp <= 0) return undefined;
    if (!aspectActivates(attacker.aim, 'aggressive', divisors, random)) return undefined;
    return { aspect: 'aggressive', target: originalTarget } as const;
  }

  if (attacker.aspect === 'big') {
    const alternatives = opponents.filter((enemy) => enemy.id !== originalTarget.id && enemy.hp > 0);
    if (alternatives.length === 0) return undefined;
    if (!aspectActivates(attacker.aim, 'big', divisors, random)) return undefined;
    let target = alternatives[0];
    if (alternatives.length > 1) target = alternatives[Math.floor(random() * alternatives.length)];
    return { aspect: 'big', target } as const;
  }

  return undefined;
}

export function applyVenomous(attacker: Combatant, target: Combatant, divisors: AspectDivisors, random = Math.random) {
  if (attacker.aspect !== 'venomous' || attacker.hp <= 0 || target.hp <= 0) return undefined;
  if (!aspectActivates(attacker.aim, 'venomous', divisors, random)) return undefined;

  target.paralysisCharges += 1;
  return {
    type: 'aspect', aspect: 'venomous', actorId: attacker.id, targetId: target.id,
    targetHp: target.hp, targetMaxHp: target.maxHp,
    targetParalysisCharges: target.paralysisCharges, targetDefeated: false,
  } as const;
}

export function applyVampiric(attacker: Combatant, divisors: AspectDivisors, random = Math.random) {
  if (attacker.aspect !== 'vampiric' || attacker.hp <= 0) return undefined;
  if (!aspectActivates(attacker.aim, 'vampiric', divisors, random)) return undefined;

  const healing = Math.min(attacker.maxHp - attacker.hp, Math.ceil(attacker.maxHp * 0.1));
  attacker.hp += healing;
  return {
    type: 'aspect', aspect: 'vampiric', actorId: attacker.id, targetId: attacker.id,
    healing, targetHp: attacker.hp, targetMaxHp: attacker.maxHp,
    targetParalysisCharges: attacker.paralysisCharges, targetDefeated: false,
  } as const;
}
