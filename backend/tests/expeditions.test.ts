import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { openDatabase } from '../src/database/database.ts';
import { runMigrations } from '../src/database/migrations.ts';
import { applyVenomous, aspectActivates, healAlly, readAspectDivisors, selectExtraAttackTarget } from '../src/game/aspects.ts';
import { attack, attackHits, calculateAttackDamage, createEnemyCombatant, createPartyCombatant, createStage, playBasicRound, playBasicStage, selectTarget, simulateExpedition, startRound } from '../src/game/expeditions.ts';
import { calculateExpeditionRewards, getExpeditionEnemies, getExpeditionMonsters, getExpeditionProgress, readExpeditionRewardsConfig, startExpedition, validateExpeditionTeam } from '../src/services/expeditions.ts';

const user = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const first = '10000000-0000-4000-8000-000000000001';
const second = '10000000-0000-4000-8000-000000000002';
const foreign = '10000000-0000-4000-8000-000000000003';
const missing = '10000000-0000-4000-8000-000000000004';
const third = 'aaaaaaaa-0000-4000-8000-000000000005';
const aspectDivisors = { hazardous: 20, healer: 20, aggressive: 30, venomous: 25, big: 30, vampiric: 25, motherly: 3 };

test('expedition rewards use each monster type, reached stage, difficulty and gatherer', () => {
  const result = { difficulty: 2, stagesReached: 3, stages: [{ outcome: 'stage_won' }, { outcome: 'stage_won' }, { outcome: 'defeat' }] } as const;
  for (const [type, resource] of Object.entries({ feather: 'crystals', feathers: 'crystals', scales: 'crystals', synthetic: 'crystals', slime: 'mushrooms', quills: 'mushrooms', normal: 'souls', fur: 'souls' })) {
    const rewards = calculateExpeditionRewards([{ type, aspect: null }], result);
    assert.equal(rewards.resources[resource as keyof typeof rewards.resources], 12);
    assert.deepEqual(rewards.eggs, { tier: 2, obtained: 0 });
  }
  const rewards = calculateExpeditionRewards([
    { type: 'slime', aspect: 'gatherer' },
    { type: 'quills', aspect: null },
    { type: 'fur', aspect: 'healer' },
  ], result);
  assert.deepEqual(rewards.resources, { crystals: 0, mushrooms: 36, souls: 12 });
  assert.throws(() => calculateExpeditionRewards([{ type: 'unknown', aspect: null }], result), /No expedition resource/);
});

test('egg rewards count victories and apply motherly independently to the base', () => {
  const party = [{ type: 'normal', aspect: 'motherly' }, { type: 'fur', aspect: 'motherly' }];
  const stages = Array.from({ length: 9 }, () => ({ outcome: 'stage_won' as const }));
  const defeat = { difficulty: 4, stagesReached: 10, stages: [...stages, { outcome: 'defeat' as const }] };
  assert.deepEqual(calculateExpeditionRewards(party, defeat).eggs, { tier: 4, obtained: 5 });
  const victory = { difficulty: 1, stagesReached: 30, stages: Array.from({ length: 30 }, () => ({ outcome: 'stage_won' as const })) };
  assert.deepEqual(calculateExpeditionRewards(party, victory).eggs, { tier: 1, obtained: 20 });
  const firstDefeat = { difficulty: 3, stagesReached: 1, stages: [{ outcome: 'defeat' as const }] };
  assert.deepEqual(calculateExpeditionRewards(party, firstDefeat).eggs, { tier: 3, obtained: 0 });
  const thirdDefeat = { difficulty: 1, stagesReached: 3, stages: [{ outcome: 'stage_won' as const }, { outcome: 'stage_won' as const }, { outcome: 'defeat' as const }] };
  assert.equal(calculateExpeditionRewards(party, thirdDefeat).eggs.obtained, 0);
  const fourthDefeat = { difficulty: 1, stagesReached: 4, stages: [...thirdDefeat.stages.slice(0, 2), { outcome: 'stage_won' as const }, { outcome: 'defeat' as const }] };
  assert.equal(calculateExpeditionRewards(party, fourthDefeat).eggs.obtained, 1);
});

test('reward configuration is editable, validated and protects integer totals', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'expedition-rewards-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'config.json');
  writeFileSync(path, JSON.stringify({ resourceMultiplier: 4, stagesPerEgg: 2 }));
  const config = readExpeditionRewardsConfig(path);
  const result = { difficulty: 1, stagesReached: 4, stages: Array.from({ length: 4 }, () => ({ outcome: 'stage_won' as const })) };
  assert.deepEqual(calculateExpeditionRewards([{ type: 'fur', aspect: 'motherly' }], result, config), {
    resources: { crystals: 0, mushrooms: 0, souls: 16 }, eggs: { tier: 1, obtained: 3 },
  });
  for (const invalid of [null, [], {}, { resourceMultiplier: 0, stagesPerEgg: 3 }, { resourceMultiplier: 2, stagesPerEgg: 1.5 }, { resourceMultiplier: Number.MAX_SAFE_INTEGER + 1, stagesPerEgg: 3 }]) {
    writeFileSync(path, JSON.stringify(invalid));
    assert.throws(() => readExpeditionRewardsConfig(path), /configuration/);
  }
  writeFileSync(path, '{');
  assert.throws(() => readExpeditionRewardsConfig(path), SyntaxError);
  assert.throws(() => calculateExpeditionRewards([{ type: 'fur', aspect: null }], result, { resourceMultiplier: Number.MAX_SAFE_INTEGER, stagesPerEgg: 3 }), /supported range/);
});

test('compiled expedition service reads the same reward configuration', async () => {
  const compiled: typeof import('../src/services/expeditions.ts') = await import(
    new URL('../dist/services/expeditions.js', import.meta.url).href
  );
  assert.deepEqual(compiled.readExpeditionRewardsConfig(), readExpeditionRewardsConfig());
});

test('near-limit expedition remains bounded across 30 stages', (context) => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', tier: 1, type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 100, spd: 100, aim: 0 };
  const party = [first, second, third].map((id, position) => createPartyCombatant({ ...base, id }, position));
  const species = [{ speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 1, type: 'normal', aspect: null, imagePath: '/rat.png', baseHp: 1, baseAtk: 0, baseSpd: 0, baseAim: 0 }];
  const rolls: number[] = [];
  for (let stage = 1; stage <= 30; stage++) {
    const enemies = Math.min(3, Math.ceil(stage / 2));
    for (let position = 0; position < enemies; position++) rolls.push(0);
    for (let round = 1; round < 50; round++) {
      for (let position = 0; position < 3; position++) {
        if (enemies > 1) rolls.push(0);
        rolls.push(0.99);
      }
      for (let position = 0; position < enemies; position++) rolls.push(0, 0.99);
    }
    for (let remaining = enemies; remaining > 0; remaining--) {
      if (remaining > 1) rolls.push(0);
      rolls.push(0);
    }
  }
  let index = 0;
  const startedAt = performance.now();
  const result = simulateExpedition(party, species, 1, () => {
    if (index >= rolls.length) throw new Error('Unexpected random draw.');
    return rolls[index++];
  }, aspectDivisors);
  const elapsedMs = performance.now() - startedAt;
  if (result.outcome !== 'completed') throw new Error('Expected a completed expedition.');
  assert.equal(result.victory, true);
  assert.equal(result.stages.length, 30);
  assert.equal(result.stages.every((stage) => stage.events.filter((event) => event.type === 'round_start').length === 50), true);
  assert.equal(index, rolls.length);
  context.diagnostic(`Controlled 30-stage/50-round simulation: ${elapsedMs.toFixed(1)} ms; JSON ${Buffer.byteLength(JSON.stringify(result))} bytes.`);
});

test('expedition completes 30 stages and keeps ordered independent stage records', () => {
  const girl = createPartyCombatant({ id: first, speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', tier: 1, type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 100, atk: 1000, spd: 100, aim: 30 }, 0);
  const species = [{ speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 2, type: 'normal', aspect: null, imagePath: '/rat.png', baseHp: 10, baseAtk: 0, baseSpd: 1, baseAim: 0 }];
  const result = simulateExpedition([girl], species, 2, () => 0, aspectDivisors);
  assert.equal(result.outcome, 'completed');
  if (result.outcome !== 'completed') throw new Error('Expected a completed expedition.');
  assert.equal(result.victory, true);
  assert.equal(result.difficulty, 2);
  assert.equal(result.stagesReached, 30);
  assert.deepEqual(result.stages.map((stage) => stage.number), Array.from({ length: 30 }, (_, index) => index + 1));
  assert.equal(result.stages.every((stage) => stage.outcome === 'stage_won'), true);
  assert.equal(result.stages[29].initialEnemies.length, 3);
  assert.equal(result.stages[29].finalEnemies.every((enemy) => enemy.hp === 0), true);
  assert.equal(result.stages[0].events.some((event) => event.type === 'attack'), true);
  assert.equal(girl.hp, 100);
  result.stages[0].finalParty[0].hp = 1;
  assert.equal(result.stages[1].initialParty[0].hp, 100);
  assert.equal(result.party[0].hp, 100);
});

test('expedition ends on defeat and reports the reached stage without changing input', () => {
  const girl = createPartyCombatant({ id: first, speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', tier: 1, type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 1, spd: 1, aim: 0 }, 0);
  const species = [{ speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 1, type: 'normal', aspect: null, imagePath: '/rat.png', baseHp: 10, baseAtk: 10, baseSpd: 10, baseAim: 0 }];
  const result = simulateExpedition([girl], species, 1, () => 0, aspectDivisors);
  assert.equal(result.outcome, 'completed');
  if (result.outcome !== 'completed') throw new Error('Expected a completed expedition.');
  assert.equal(result.victory, false);
  assert.equal(result.stagesReached, 1);
  assert.equal(result.stages.length, 1);
  assert.equal(result.stages[0].outcome, 'defeat');
  assert.equal(result.stages[0].finalParty[0].hp, 0);
  assert.equal(girl.hp, 10);
});

test('expedition carries HP and paralysis between stages', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', tier: 1, type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 100, atk: 10, aim: 30 };
  const firstGirl = createPartyCombatant({ ...base, id: first, spd: 10 }, 0);
  const secondGirl = createPartyCombatant({ ...base, id: second, maxHp: 1, spd: 8 }, 1);
  const species = [{ speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 1, type: 'normal', aspect: 'venomous', imagePath: '/rat.png', baseHp: 15, baseAtk: 1, baseSpd: 9, baseAim: 30 }];
  const result = simulateExpedition([firstGirl, secondGirl], species, 1, () => 0, aspectDivisors);
  if (result.outcome !== 'completed') throw new Error('Expected a completed expedition.');
  assert.equal(result.stages[0].finalParty[0].hp, 99);
  assert.equal(result.stages[0].finalParty[0].paralysisCharges, 1);
  assert.deepEqual(result.stages[1].initialParty, result.stages[0].finalParty);
  assert.equal(result.stages[1].events.some((event) => event.type === 'paralysis_skip' && event.actorId === firstGirl.id), true);
  assert.equal(firstGirl.paralysisCharges, 0);
});

test('expedition cancels on the round limit without a normal result or partial log', () => {
  const girl = createPartyCombatant({ id: first, speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', tier: 1, type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 0, spd: 1, aim: 0 }, 0);
  const species = [{ speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 1, type: 'normal', aspect: null, imagePath: '/rat.png', baseHp: 10, baseAtk: 0, baseSpd: 1, baseAim: 0 }];
  const result = simulateExpedition([girl], species, 1, () => 0, aspectDivisors);
  assert.deepEqual(result, { outcome: 'round_limit', stage: 1 });
  assert.equal(girl.hp, 10);
});

test('a round limit in a later stage cancels the entire expedition', () => {
  const girl = createPartyCombatant({ id: first, speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', tier: 1, type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 1, spd: 5, aim: 0 }, 0);
  const base = { nameEn: 'Enemy', nameEs: 'Enemigo', difficulty: 1, type: 'normal', aspect: null, imagePath: '/enemy.png', baseAtk: 0, baseSpd: 1, baseAim: 0 };
  const species = [{ ...base, speciesId: 'weak', baseHp: 1 }, { ...base, speciesId: 'strong', baseHp: 100 }];
  const rolls = [0, 0, 0.75];
  let index = 0;
  const result = simulateExpedition([girl], species, 1, () => rolls[index++] ?? 0, aspectDivisors);
  assert.deepEqual(result, { outcome: 'round_limit', stage: 2 });
  assert.equal(girl.hp, 10);
});

test('failed aggressive and big activation produces no extra hit', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 20, atk: 1, spd: 5, aim: 15 };
  for (const aspect of ['aggressive', 'big']) {
    const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect, spd: 9 }, 0);
    const firstEnemy = createEnemyCombatant({ ...base, difficulty: 1, atk: 0 }, 1, 0);
    const otherEnemy = createEnemyCombatant({ ...base, difficulty: 1, atk: 0 }, 1, 1);
    const rolls = [0, 0, 0.5];
    let index = 0;
    const result = playBasicRound([girl], [firstEnemy, otherEnemy], 1, () => rolls[index++] ?? 0, aspectDivisors);
    if (result.outcome !== 'played') throw new Error('Expected a played round.');
    const attacks = result.events.filter((event) => event.type === 'attack').filter((event) => event.attackerId === girl.id);
    assert.equal(attacks.length, 1);
    assert.equal(attacks[0].aspect, undefined);
  }
});

test('a paralyzed healer skips the action rather than healing or attacking', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 20, atk: 0, spd: 5, aim: 30 };
  const healer = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'healer', spd: 9 }, 0);
  const ally = createPartyCombatant({ ...base, id: second, tier: 1 }, 1);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 0);
  healer.paralysisCharges = 1;
  ally.hp = 10;
  const result = playBasicRound([healer, ally], [enemy], 1, () => 0, aspectDivisors);
  if (result.outcome !== 'played') throw new Error('Expected a played round.');
  assert.equal(result.events.some((event) => event.type === 'paralysis_skip' && event.actorId === healer.id), true);
  assert.equal(result.events.some((event) => event.type === 'aspect' && event.actorId === healer.id), false);
  assert.equal(result.events.some((event) => event.type === 'attack' && event.attackerId === healer.id), false);
  assert.equal(ally.hp, 10);
});

test('ordered combat log reconstructs HP, paralysis and defeats across all six aspects', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 30, atk: 2, spd: 5, aim: 30 };
  const venom = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'venomous', spd: 9, atk: 3 }, 0);
  const healer = createPartyCombatant({ ...base, id: second, tier: 1, aspect: 'healer', spd: 8 }, 1);
  const aggressive = createPartyCombatant({ ...base, id: third, tier: 1, aspect: 'aggressive', spd: 7, atk: 4 }, 2);
  const hazardous = createEnemyCombatant({ ...base, difficulty: 1, aspect: 'hazardous', spd: 6, atk: 1 }, 1, 0);
  const vampiric = createEnemyCombatant({ ...base, difficulty: 1, aspect: 'vampiric', spd: 5 }, 1, 1);
  const big = createEnemyCombatant({ ...base, difficulty: 1, aspect: 'big', spd: 4 }, 1, 2);
  hazardous.hp = 20;
  vampiric.hp = 10;
  const combatants = [venom, healer, aggressive, hazardous, vampiric, big];
  const replay = new Map(combatants.map((combatant) => [combatant.id, {
    hp: combatant.hp, maxHp: combatant.maxHp, paralysisCharges: combatant.paralysisCharges,
  }]));
  const seenAspects = new Set<string>();
  const defeated = new Set<string>();

  for (let round = 1; round <= 2; round++) {
    const result = playBasicRound([venom, healer, aggressive], [hazardous, vampiric, big], round, () => 0, aspectDivisors);
    if (result.outcome !== 'played') throw new Error('Expected a played round.');
    for (const event of result.events) {
      if (event.type === 'round_start') continue;
      if (event.type === 'defeat') {
        assert.equal(replay.get(event.combatantId)?.hp, 0);
        defeated.add(event.combatantId);
        continue;
      }
      if (event.type === 'paralysis_skip') {
        const actor = replay.get(event.actorId);
        if (!actor) throw new Error('Unknown actor.');
        assert.equal(actor.paralysisCharges - 1, event.paralysisCharges);
        assert.equal(actor.hp, event.hp);
        actor.paralysisCharges = event.paralysisCharges;
        continue;
      }

      const target = replay.get(event.targetId);
      if (!target) throw new Error('Unknown target.');
      if (event.type === 'attack') {
        if (event.aspect) seenAspects.add(event.aspect);
        assert.equal(target.hp - event.damage, event.targetHp);
      } else {
        seenAspects.add(event.aspect);
        if (event.aspect === 'hazardous') assert.equal(target.hp - event.damage, event.targetHp);
        if (event.aspect === 'healer' || event.aspect === 'vampiric') assert.equal(target.hp + event.healing, event.targetHp);
        if (event.aspect === 'venomous') assert.equal(target.paralysisCharges + 1, event.targetParalysisCharges);
      }
      target.hp = event.targetHp;
      target.paralysisCharges = event.targetParalysisCharges;
      assert.equal(target.maxHp, event.targetMaxHp);
      assert.equal(event.targetDefeated, target.hp === 0);
    }
  }

  assert.deepEqual([...seenAspects].sort(), ['aggressive', 'big', 'hazardous', 'healer', 'vampiric', 'venomous']);
  assert.deepEqual([...defeated], [hazardous.id]);
  for (const combatant of combatants) {
    assert.deepEqual(replay.get(combatant.id), {
      hp: combatant.hp, maxHp: combatant.maxHp, paralysisCharges: combatant.paralysisCharges,
    });
  }
});

test('venomous charges accumulate and each skips one action before being consumed', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 100, atk: 1, spd: 5, aim: 25 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'venomous', spd: 9 }, 0);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 0);
  assert.equal(applyVenomous(girl, enemy, aspectDivisors, () => 0)?.targetParalysisCharges, 1);
  assert.equal(applyVenomous(girl, enemy, aspectDivisors, () => 0)?.targetParalysisCharges, 2);
  girl.aspect = null;

  for (const [round, charges] of [[1, 1], [2, 0]]) {
    const result = playBasicRound([girl], [enemy], round, () => 0, aspectDivisors);
    if (result.outcome !== 'played') throw new Error('Expected a played round.');
    assert.equal(enemy.paralysisCharges, charges);
    const skipped = result.events.find((event) => event.type === 'paralysis_skip' && event.actorId === enemy.id);
    assert.deepEqual(skipped, {
      type: 'paralysis_skip', round, actorId: enemy.id, hp: enemy.hp, maxHp: enemy.maxHp,
      paralysisCharges: charges, defeated: false,
    });
    assert.equal(result.events.some((event) => event.type === 'attack' && event.attackerId === enemy.id), false);
  }
  const next = playBasicRound([girl], [enemy], 3, () => 0, aspectDivisors);
  if (next.outcome !== 'played') throw new Error('Expected a played round.');
  assert.equal(next.events.some((event) => event.type === 'attack' && event.attackerId === enemy.id), true);
});

test('reward aspects do not produce combat effects or reward events', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 20, atk: 1, spd: 5, aim: 25 };
  for (const aspect of ['gatherer', 'motherly']) {
    const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect, spd: 9 }, 0);
    const enemy = createEnemyCombatant({ ...base, difficulty: 1, atk: 0 }, 1, 0);
    const result = playBasicRound([girl], [enemy], 1, () => 0, aspectDivisors);
    if (result.outcome !== 'played') throw new Error('Expected a played round.');
    assert.deepEqual(result.events.map((event) => event.type), ['round_start', 'attack', 'attack']);
    assert.equal(enemy.hp, 19);
    assert.equal(girl.hp, 20);
  }
});

test('venomous applies on a hit but not on a miss or a defeated target', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 1, spd: 5, aim: 25 };
  for (const scenario of ['hit', 'miss', 'lethal', 'activation_fails']) {
    const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'venomous', spd: 9, atk: scenario === 'lethal' ? 10 : 1 }, 0);
    const enemy = createEnemyCombatant({ ...base, difficulty: 1, atk: 0 }, 1, 0);
    const rolls = scenario === 'miss' ? [0.99, 0] : scenario === 'activation_fails' ? [0, 0.2, 0] : [0, 0];
    const divisors = scenario === 'activation_fails' ? { ...aspectDivisors, venomous: 250 } : aspectDivisors;
    let index = 0;
    const result = playBasicRound([girl], [enemy], 1, () => rolls[index++] ?? 0, divisors);
    if (result.outcome !== 'played') throw new Error('Expected a played round.');
    const venom = result.events.filter((event) => event.type === 'aspect' && event.aspect === 'venomous');
    assert.equal(venom.length, scenario === 'hit' ? 1 : 0);
    assert.equal(result.events.some((event) => event.type === 'paralysis_skip' && event.actorId === enemy.id), scenario === 'hit');
  }
});

test('paralysis and HP persist into the next stage without consuming a charge after the last enemy falls', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 10, spd: 5, aim: 25 };
  const killer = createPartyCombatant({ ...base, id: first, tier: 1, spd: 9 }, 0);
  const paralyzed = createPartyCombatant({ ...base, id: second, tier: 1 }, 1);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1, spd: 1 }, 1, 0);
  paralyzed.hp = 6;
  paralyzed.paralysisCharges = 2;
  const result = playBasicRound([killer, paralyzed], [enemy], 1, () => 0, aspectDivisors);
  if (result.outcome !== 'played') throw new Error('Expected a played round.');
  assert.equal(paralyzed.paralysisCharges, 2);
  assert.equal(result.events.some((event) => event.type === 'paralysis_skip'), false);
  const species = [{ speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 1, type: 'fur', aspect: null, imagePath: '/rat.png', baseHp: 10, baseAtk: 1, baseSpd: 1, baseAim: 1 }];
  const nextStage = createStage(2, [killer, paralyzed], species, () => 0);
  assert.equal(nextStage.initialParty[1].hp, 6);
  assert.equal(nextStage.initialParty[1].paralysisCharges, 2);
});

test('vampiric heals after a lethal hit, rounds up and never exceeds maximum HP', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 21, atk: 10, spd: 5, aim: 25 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'vampiric', spd: 9 }, 0);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1, maxHp: 10 }, 1, 0);
  girl.hp = 19;
  const result = playBasicRound([girl], [enemy], 1, () => 0, aspectDivisors);
  if (result.outcome !== 'played') throw new Error('Expected a played round.');
  const healing = result.events.find((event) => event.type === 'aspect' && event.aspect === 'vampiric');
  assert.equal(healing?.healing, 2);
  assert.equal(girl.hp, 21);
  assert.equal(enemy.hp, 0);

  girl.hp = 10;
  const nextEnemy = createEnemyCombatant({ ...base, difficulty: 1, maxHp: 10 }, 2, 0);
  const next = playBasicRound([girl], [nextEnemy], 1, () => 0, aspectDivisors);
  if (next.outcome !== 'played') throw new Error('Expected a played round.');
  const roundedHealing = next.events.find((event) => event.type === 'aspect' && event.aspect === 'vampiric');
  assert.equal(roundedHealing?.healing, 3);
  assert.equal(girl.hp, 13);
});

test('vampiric does not activate on a miss, failed roll or lethal hazardous counter', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 20, atk: 1, spd: 5, aim: 25 };
  for (const scenario of ['miss', 'activation_fails', 'counter']) {
    const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'vampiric', spd: 9 }, 0);
    const enemy = createEnemyCombatant({ ...base, difficulty: 1, aspect: scenario === 'counter' ? 'hazardous' : null, atk: scenario === 'counter' ? 20 : 0 }, 1, 0);
    girl.hp = 10;
    const rolls = scenario === 'miss' ? [0.99, 0] : scenario === 'activation_fails' ? [0, 0.2, 0] : [0, 0];
    const divisors = scenario === 'activation_fails' ? { ...aspectDivisors, vampiric: 250 } : aspectDivisors;
    let index = 0;
    const result = playBasicRound([girl], [enemy], 1, () => rolls[index++] ?? 0, divisors);
    if (result.outcome !== 'played') throw new Error('Expected a played round.');
    assert.equal(result.events.some((event) => event.type === 'aspect' && event.aspect === 'vampiric'), false);
    assert.equal(girl.hp, scenario === 'counter' ? 0 : 10);
  }
});

test('aggressive hits the same living target once more without an accuracy roll or recursion', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 100, atk: 7, spd: 5, aim: 30 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'aggressive', spd: 9 }, 0);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1, atk: 0 }, 1, 0);
  const result = playBasicRound([girl], [enemy], 1, () => 0, aspectDivisors);
  if (result.outcome !== 'played') throw new Error('Expected a played round.');
  const hits = result.events.filter((event) => event.type === 'attack').filter((event) => event.attackerId === girl.id);
  assert.equal(hits.length, 2);
  assert.equal(hits[1].aspect, 'aggressive');
  assert.equal(hits[1].targetId, enemy.id);
  assert.equal(hits[1].hit, true);
  assert.equal(enemy.hp, 86);
  assert.equal(attack(girl, enemy, () => { throw new Error('Unexpected accuracy roll.'); }, true)?.hit, true);
});

test('aggressive does not repeat a miss, a lethal hit or after being defeated by hazardous', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 10, spd: 5, aim: 30 };
  for (const scenario of ['miss', 'lethal', 'counter']) {
    const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'aggressive', spd: 9, atk: scenario === 'counter' ? 1 : 10 }, 0);
    const enemy = createEnemyCombatant({ ...base, difficulty: 1, aspect: scenario === 'counter' ? 'hazardous' : null, atk: scenario === 'counter' ? 10 : 0 }, 1, 0);
    let rolls = 0;
    const result = playBasicRound([girl], [enemy], 1, () => {
      rolls++;
      return scenario === 'miss' && rolls === 1 ? 0.99 : 0;
    }, aspectDivisors);
    if (result.outcome !== 'played') throw new Error('Expected a played round.');
    assert.equal(result.events.some((event) => event.type === 'attack' && event.aspect === 'aggressive'), false);
    if (scenario === 'counter') assert.equal(girl.hp, 0);
  }
});

test('big chooses uniformly among other living targets and does not target the original', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 20, atk: 1, spd: 5, aim: 30 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'big' }, 0);
  const original = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 0);
  const firstAlternative = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 1);
  const secondAlternative = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 2);
  let rolls = [0, 0.499999];
  let index = 0;
  assert.equal(selectExtraAttackTarget(girl, original, [original, firstAlternative, secondAlternative], aspectDivisors, () => rolls[index++])?.target, firstAlternative);
  rolls = [0, 0.5];
  index = 0;
  assert.equal(selectExtraAttackTarget(girl, original, [original, firstAlternative, secondAlternative], aspectDivisors, () => rolls[index++])?.target, secondAlternative);
  firstAlternative.hp = 0;
  original.hp = 0;
  assert.equal(selectExtraAttackTarget(girl, original, [original, firstAlternative, secondAlternative], aspectDivisors, () => 0)?.target, secondAlternative);
  secondAlternative.hp = 0;
  assert.equal(selectExtraAttackTarget(girl, original, [original, firstAlternative, secondAlternative], aspectDivisors, () => 0), undefined);
});

test('big extra hit can trigger lethal hazardous without another extra attack', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 10, spd: 5, aim: 30 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'big', spd: 9 }, 0);
  const original = createEnemyCombatant({ ...base, difficulty: 1, atk: 0 }, 1, 0);
  const thorny = createEnemyCombatant({ ...base, difficulty: 1, aspect: 'hazardous' }, 1, 1);
  const result = playBasicRound([girl], [original, thorny], 1, () => 0, aspectDivisors);
  if (result.outcome !== 'played') throw new Error('Expected a played round.');
  const extra = result.events.filter((event) => event.type === 'attack').filter((event) => event.aspect === 'big');
  assert.equal(extra.length, 1);
  assert.equal(extra[0].targetId, thorny.id);
  assert.equal(extra[0].hit, true);
  assert.equal(result.events.filter((event) => event.type === 'aspect' && event.aspect === 'hazardous').length, 1);
  assert.equal(girl.hp, 0);
  assert.equal(original.hp, 0);
  assert.equal(thorny.hp, 0);
  assert.equal(startRound([girl], [original, thorny]).outcome, 'defeat');
});

test('aggressive extra hit can trigger hazardous when the initial hit did not', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 20, atk: 2, spd: 5, aim: 10 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'aggressive', spd: 9, aim: 30 }, 0);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1, aspect: 'hazardous' }, 1, 0);
  const rolls = [0, 0.5, 0, 0, 0];
  let index = 0;
  const result = playBasicRound([girl], [enemy], 1, () => rolls[index++], aspectDivisors);
  if (result.outcome !== 'played') throw new Error('Expected a played round.');
  assert.deepEqual(result.events.map((event) => event.type), ['round_start', 'attack', 'attack', 'aspect', 'attack']);
  assert.equal(result.events.filter((event) => event.type === 'aspect' && event.aspect === 'hazardous').length, 1);
  assert.equal(enemy.hp, 16);
  assert.equal(girl.hp, 16);
});

test('healer chooses only injured living allies in formation order and rounds healing up', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'slime', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 2, spd: 3, aim: 20, tier: 1 };
  const healer = createPartyCombatant({ ...base, id: first, aspect: 'healer' }, 0);
  const allyFirst = createPartyCombatant({ ...base, id: second }, 1);
  const allySecond = createPartyCombatant({ ...base, id: third }, 2);
  healer.hp = 1;
  allyFirst.hp = 6;
  allySecond.hp = 1;
  let rolls = [0, 0.7];
  let index = 0;
  const secondHealing = healAlly(healer, [allySecond, healer, allyFirst], aspectDivisors, () => rolls[index++]);
  assert.equal(secondHealing?.targetId, allySecond.id);
  assert.equal(secondHealing?.healing, 2);
  assert.equal(allySecond.hp, 3);
  assert.equal(healer.hp, 1);

  rolls = [0, 0.699999];
  index = 0;
  const firstHealing = healAlly(healer, [allySecond, healer, allyFirst], aspectDivisors, () => rolls[index++]);
  assert.equal(firstHealing?.targetId, allyFirst.id);
  assert.equal(firstHealing?.healing, 1);
  assert.equal(allyFirst.hp, 7);
  allyFirst.hp = 0;
  allySecond.hp = 9;
  const lastHealing = healAlly(healer, [healer, allyFirst, allySecond], aspectDivisors, () => 0);
  assert.equal(lastHealing?.targetId, allySecond.id);
  assert.equal(lastHealing?.healing, 1);
  assert.equal(allySecond.hp, 10);
  assert.equal(healAlly(healer, [healer, allyFirst, allySecond], aspectDivisors, () => 0), undefined);
  allySecond.hp = 8;
  healer.aim = 5;
  assert.equal(healAlly(healer, [healer, allySecond], aspectDivisors, () => 0.25), undefined);
  assert.equal(allySecond.hp, 8);
});

test('healer replaces an attack only when an eligible ally is healed', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 1, spd: 5, aim: 20 };
  const healer = createPartyCombatant({ ...base, id: first, tier: 1, aspect: 'healer', spd: 9 }, 0);
  const ally = createPartyCombatant({ ...base, id: second, tier: 1 }, 1);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1, spd: 0, atk: 0 }, 1, 0);
  ally.hp = 5;
  const result = playBasicRound([healer, ally], [enemy], 1, () => 0, aspectDivisors);
  if (result.outcome !== 'played') throw new Error('Expected a played round.');
  const healing = result.events.find((event) => event.type === 'aspect' && event.aspect === 'healer');
  assert.equal(healing?.actorId, healer.id);
  assert.equal(ally.hp, 6);
  assert.equal(result.events.some((event) => event.type === 'attack' && event.attackerId === healer.id), false);

  ally.hp = ally.maxHp;
  const next = playBasicRound([healer, ally], [enemy], 2, () => 0, aspectDivisors);
  if (next.outcome !== 'played') throw new Error('Expected a played round.');
  assert.equal(next.events.some((event) => event.type === 'attack' && event.attackerId === healer.id), true);
});

test('hazardous can counter on defeat with type advantage without chaining aspects', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', aspect: 'hazardous', imagePath: '/slime.png', maxHp: 10, atk: 10, spd: 5, aim: 20 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1, type: 'quills', spd: 9 }, 0);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1, type: 'synthetic', atk: 6 }, 1, 0);
  const result = playBasicRound([girl], [enemy], 1, () => 0, aspectDivisors);
  if (result.outcome !== 'played') throw new Error('Expected a played round.');
  assert.deepEqual(result.events.map((event) => event.type), ['round_start', 'attack', 'defeat', 'aspect', 'defeat']);
  const counter = result.events.find((event) => event.type === 'aspect' && event.aspect === 'hazardous');
  assert.equal(counter?.actorId, enemy.id);
  assert.equal(counter?.damage, 10);
  assert.equal(girl.hp, 0);
  assert.equal(enemy.hp, 0);
  assert.equal(startRound([girl], [enemy]).outcome, 'defeat');
});

test('hazardous does not trigger on a miss, zero damage or a failed activation', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 100, atk: 1, spd: 5, aim: 0 };
  for (const scenario of ['miss', 'zero', 'activation_fails']) {
    const girl = createPartyCombatant({ ...base, id: first, tier: 1, spd: 9, atk: scenario === 'zero' ? 0 : 1 }, 0);
    const enemy = createEnemyCombatant({ ...base, difficulty: 1, aspect: 'hazardous', aim: 5, atk: 0 }, 1, 0);
    const rolls = scenario === 'miss' ? [0.9, 0] : scenario === 'zero' ? [0, 0] : [0, 0.25, 0];
    let index = 0;
    const result = playBasicRound([girl], [enemy], 1, () => rolls[index++], aspectDivisors);
    if (result.outcome !== 'played') throw new Error('Expected a played round.');
    assert.equal(result.events.some((event) => event.type === 'aspect' && event.aspect === 'hazardous'), false);
    assert.equal(girl.hp, girl.maxHp);
  }
});

test('aspect divisors load equally from source and compiled code', async () => {
  const compiled: typeof import('../src/game/aspects.ts') = await import(
    new URL('../dist/game/aspects.js', import.meta.url).href
  );
  const source = readAspectDivisors();
  assert.deepEqual(compiled.readAspectDivisors(), source);
  assert.equal(typeof source.motherly, 'number');
});

test('aspect configuration rejects invalid divisors and malformed JSON', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'monster-aspects-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'aspects.json');
  const config = { hazardous: 20, healer: 20, aggressive: 30, venomous: 25, big: 30, vampiric: 25, motherly: 3 };

  writeFileSync(path, JSON.stringify(config));
  assert.deepEqual(readAspectDivisors(path), config);
  for (const name of Object.keys(config)) {
    for (const invalid of [0, -1, null, '20']) {
      writeFileSync(path, JSON.stringify({ ...config, [name]: invalid }));
      assert.throws(() => readAspectDivisors(path), /positive finite number/);
    }
    const missing: Record<string, number> = { ...config };
    delete missing[name];
    writeFileSync(path, JSON.stringify(missing));
    assert.throws(() => readAspectDivisors(path), /positive finite number/);
  }
  writeFileSync(path, JSON.stringify(config).replace('"motherly":3', '"motherly":1e999'));
  assert.throws(() => readAspectDivisors(path), /positive finite number/);
  for (const invalid of ['null', '[]', '{']) {
    writeFileSync(path, invalid);
    assert.throws(() => readAspectDivisors(path));
  }
});

test('combat aspect activation uses AIM and caps probability at 100 percent', () => {
  const divisors = { hazardous: 20, healer: 20, aggressive: 30, venomous: 25, big: 30, vampiric: 25, motherly: 3 };
  assert.equal(aspectActivates(0, 'hazardous', divisors, () => 0), false);
  assert.equal(aspectActivates(5, 'hazardous', divisors, () => 0.249999), true);
  assert.equal(aspectActivates(5, 'hazardous', divisors, () => 0.25), false);
  assert.equal(aspectActivates(20, 'hazardous', divisors, () => 0.999999), true);
  assert.equal(aspectActivates(100, 'hazardous', divisors, () => 0.999999), true);
  assert.equal(aspectActivates(5, 'aggressive', { ...divisors, aggressive: 5 }, () => 0.999999), true);
});

test('stage can be won in round 50 but cancels before starting round 51', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 100, atk: 1, spd: 5, aim: 0 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1 }, 0);
  const enemy = createEnemyCombatant({ ...base, maxHp: 50, atk: 0, difficulty: 1 }, 1, 0);
  const won = playBasicStage([girl], [enemy], () => 0);
  assert.equal(won.outcome, 'stage_won');
  if (won.outcome !== 'stage_won') throw new Error('Expected stage victory.');
  assert.equal(won.events.filter((event) => event.type === 'round_start').length, 50);
  assert.equal(won.events.at(-1)?.type, 'defeat');
  assert.equal(enemy.hp, 0);

  const secondGirl = createPartyCombatant({ ...base, id: second, tier: 1 }, 0);
  const secondEnemy = createEnemyCombatant({ ...base, maxHp: 51, atk: 0, difficulty: 1 }, 1, 0);
  let rolls = 0;
  const cancelled = playBasicStage([secondGirl], [secondEnemy], () => { rolls++; return 0; });
  assert.deepEqual(cancelled, { outcome: 'round_limit' });
  assert.equal(rolls, 100);
  assert.equal(secondEnemy.hp, 1);

  const lastGirl = createPartyCombatant({ ...base, id: third, tier: 1, maxHp: 50, atk: 0 }, 0);
  const fastEnemy = createEnemyCombatant({ ...base, atk: 1, spd: 6, difficulty: 1 }, 1, 0);
  const lost = playBasicStage([lastGirl], [fastEnemy], () => 0);
  assert.equal(lost.outcome, 'defeat');
  if (lost.outcome !== 'defeat') throw new Error('Expected party defeat.');
  assert.equal(lost.events.filter((event) => event.type === 'round_start').length, 50);
  assert.equal(lastGirl.hp, 0);
});

test('stage defeat and attack events reconstruct HP and defeated combatants', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 7, atk: 2, spd: 5, aim: 0 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1 }, 0);
  const enemy = createEnemyCombatant({ ...base, atk: 3, difficulty: 1 }, 1, 0);
  const startingHp = new Map([[girl.id, girl.hp], [enemy.id, enemy.hp]]);
  const result = playBasicStage([girl], [enemy], () => 0);
  assert.equal(result.outcome, 'defeat');
  if (result.outcome !== 'defeat') throw new Error('Expected party defeat.');

  const defeated = new Set<string>();
  for (const event of result.events) {
    if (event.type === 'attack') {
      const previousHp = startingHp.get(event.targetId);
      assert.notEqual(previousHp, undefined);
      assert.equal(previousHp! - event.damage, event.targetHp);
      startingHp.set(event.targetId, event.targetHp);
    }
    if (event.type === 'defeat') defeated.add(event.combatantId);
  }
  assert.equal(startingHp.get(girl.id), girl.hp);
  assert.equal(startingHp.get(enemy.id), enemy.hp);
  assert.deepEqual([...defeated], [girl.id]);
  assert.equal(result.events.at(-1)?.type, 'defeat');
});

test('stage immediately reports defeated teams without starting a round', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 2, spd: 5, aim: 0 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1 }, 0);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 0);
  girl.hp = 0;
  enemy.hp = 0;
  assert.deepEqual(playBasicStage([girl], [enemy]), { outcome: 'defeat', events: [] });
});

test('attack records misses, damage and defeat without reducing HP below zero', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'slime', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 7, spd: 3, aim: 0 };
  const attacker = createPartyCombatant({ ...base, id: first, tier: 1 }, 0);
  const target = createEnemyCombatant({ ...base, type: 'feathers', difficulty: 1 }, 1, 0);
  target.paralysisCharges = 2;

  assert.deepEqual(attack(attacker, target, () => 0.7), {
    type: 'attack', attackerId: attacker.id, targetId: target.id, hit: false, damage: 0,
    targetHp: 10, targetMaxHp: 10, targetParalysisCharges: 2, targetDefeated: false,
  });
  assert.deepEqual(attack(attacker, target, () => 0), {
    type: 'attack', attackerId: attacker.id, targetId: target.id, hit: true, damage: 10,
    targetHp: 0, targetMaxHp: 10, targetParalysisCharges: 2, targetDefeated: true,
  });
  assert.equal(attack(attacker, target, () => 0), undefined);
  target.hp = 10;
  attacker.hp = 0;
  assert.equal(attack(attacker, target, () => 0), undefined);
  assert.equal(target.hp, 10);
});

test('basic round logs order, attacks and defeats and skips combatants defeated before acting', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 10, spd: 5, aim: 0 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1, spd: 8 }, 0);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 0);
  const result = playBasicRound([girl], [enemy], 1, () => 0);

  assert.deepEqual(result, {
    outcome: 'played',
    events: [
      { type: 'round_start', round: 1, order: [girl.id, enemy.id] },
      { type: 'attack', round: 1, attackerId: girl.id, targetId: enemy.id, hit: true, damage: 10, targetHp: 0, targetMaxHp: 10, targetParalysisCharges: 0, targetDefeated: true },
      { type: 'defeat', round: 1, combatantId: enemy.id },
    ],
  });
  assert.equal(girl.hp, 10);
  assert.deepEqual(playBasicRound([girl], [enemy], 2), { outcome: 'stage_won' });
});

test('basic round records a miss and a later hit in turn order', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'normal', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 3, spd: 5, aim: 0 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1 }, 0);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 0);
  const rolls = [0.9, 0];
  let index = 0;
  const result = playBasicRound([girl], [enemy], 3, () => rolls[index++]);
  if (result.outcome !== 'played') throw new Error('Expected a played round.');

  assert.deepEqual(result.events.map((event) => event.type), ['round_start', 'attack', 'attack']);
  const attacks = result.events.filter((event) => event.type === 'attack');
  assert.deepEqual(attacks.map((event) => [event.attackerId, event.hit, event.damage, event.targetHp]), [
    [girl.id, false, 0, 10], [enemy.id, true, 3, 7],
  ]);
  assert.equal(girl.hp, 7);
  assert.equal(enemy.hp, 10);
});

test('target selection uses the formation of living combatants and probability boundaries', () => {
  const base = { speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', type: 'fur', aspect: null, imagePath: '/rat.png', maxHp: 10, atk: 2, spd: 3, aim: 1, difficulty: 1 };
  const firstEnemy = createEnemyCombatant(base, 1, 0);
  const secondEnemy = createEnemyCombatant(base, 1, 1);
  const thirdEnemy = createEnemyCombatant(base, 1, 2);
  const team = [thirdEnemy, firstEnemy, secondEnemy];

  assert.equal(selectTarget(team, () => 0.499999), firstEnemy);
  assert.equal(selectTarget(team, () => 0.5), secondEnemy);
  assert.equal(selectTarget(team, () => 0.849999), secondEnemy);
  assert.equal(selectTarget(team, () => 0.85), thirdEnemy);
  secondEnemy.hp = 0;
  assert.equal(selectTarget(team, () => 0.699999), firstEnemy);
  assert.equal(selectTarget(team, () => 0.7), thirdEnemy);
  firstEnemy.hp = 0;
  assert.equal(selectTarget(team), thirdEnemy);
  thirdEnemy.hp = 0;
  assert.equal(selectTarget(team), undefined);
  assert.deepEqual(team, [thirdEnemy, firstEnemy, secondEnemy]);
});

test('attack hit chance interpolates AIM 0 to 10 and stays capped at 95 percent', () => {
  const base = { speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', type: 'fur', aspect: null, imagePath: '/rat.png', maxHp: 10, atk: 2, spd: 3, aim: 0, difficulty: 1 };
  const attacker = createEnemyCombatant(base, 1, 0);

  assert.equal(attackHits(attacker, () => 0.699999), true);
  assert.equal(attackHits(attacker, () => 0.7), false);
  attacker.aim = 5;
  assert.equal(attackHits(attacker, () => 0.824999), true);
  assert.equal(attackHits(attacker, () => 0.825), false);
  attacker.aim = 10;
  assert.equal(attackHits(attacker, () => 0.949999), true);
  assert.equal(attackHits(attacker, () => 0.95), false);
  attacker.aim = 100;
  assert.equal(attackHits(attacker, () => 0.95), false);
});

test('attack damage applies each type advantage and the feather alias', () => {
  const base = { speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', type: 'fur', aspect: null, imagePath: '/rat.png', maxHp: 10, atk: 7, spd: 3, aim: 1, difficulty: 1 };
  const attacker = createEnemyCombatant(base, 1, 0);
  const target = createEnemyCombatant(base, 1, 1);
  const advantages = [
    ['synthetic', 'quills'], ['quills', 'fur'], ['fur', 'scales'],
    ['scales', 'slime'], ['slime', 'feathers'], ['feathers', 'synthetic'],
    ['slime', 'feather'], ['feather', 'synthetic'],
  ];
  for (const [attackType, targetType] of advantages) {
    attacker.type = attackType;
    target.type = targetType;
    assert.equal(calculateAttackDamage(attacker, target), 14);
    assert.equal(calculateAttackDamage(target, attacker), 7);
  }
  attacker.type = 'normal';
  target.type = 'synthetic';
  assert.equal(calculateAttackDamage(attacker, target), 7);
  attacker.type = 'synthetic';
  target.type = 'normal';
  assert.equal(calculateAttackDamage(attacker, target), 7);
  assert.equal(target.hp, 10);
});

test('round start prioritizes party defeat when both sides are defeated', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'slime', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 2, spd: 3, aim: 1 };
  const girl = createPartyCombatant({ ...base, id: first, tier: 1 }, 0);
  const enemy = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 0);

  enemy.hp = 0;
  assert.deepEqual(startRound([girl], [enemy]), { outcome: 'stage_won' });
  girl.hp = 0;
  assert.deepEqual(startRound([girl], [enemy]), { outcome: 'defeat' });
  enemy.hp = 10;
  assert.deepEqual(startRound([girl], [enemy]), { outcome: 'defeat' });
});

test('round order uses SPD then side and formation without changing either formation', () => {
  const base = { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', type: 'slime', aspect: null, imagePath: '/slime.png', maxHp: 10, atk: 2, spd: 5, aim: 1 };
  const girlFirst = createPartyCombatant({ ...base, id: first, tier: 1 }, 0);
  const girlSecond = createPartyCombatant({ ...base, id: second, tier: 1 }, 1);
  const defeated = createPartyCombatant({ ...base, id: third, tier: 1, spd: 100 }, 2);
  defeated.hp = 0;
  const enemyFirst = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 0);
  const enemySecond = createEnemyCombatant({ ...base, difficulty: 1, spd: 8 }, 1, 1);
  const enemyThird = createEnemyCombatant({ ...base, difficulty: 1 }, 1, 2);
  const party = [girlSecond, defeated, girlFirst];
  const enemies = [enemyThird, enemySecond, enemyFirst];

  const result = startRound(party, enemies);
  assert.equal(result.outcome, 'ongoing');
  if (result.outcome !== 'ongoing') throw new Error('Expected an ongoing round.');
  assert.deepEqual(result.order.map((combatant) => combatant.id), [
    enemySecond.id, girlFirst.id, girlSecond.id, enemyFirst.id, enemyThird.id,
  ]);
  assert.deepEqual(party.map((combatant) => combatant.id), [girlSecond.id, defeated.id, girlFirst.id]);
  assert.deepEqual(enemies.map((combatant) => combatant.id), [enemyThird.id, enemySecond.id, enemyFirst.id]);

  enemySecond.hp = 0;
  const nextRound = startRound(party, enemies);
  assert.equal(nextRound.outcome, 'ongoing');
  if (nextRound.outcome !== 'ongoing') throw new Error('Expected an ongoing round.');
  assert.equal(nextRound.order[0].id, girlFirst.id);
  assert.equal(nextRound.order.includes(enemySecond), false);
});

test('combatants start at maximum HP with no paralysis and retain their formation', () => {
  const monster = {
    id: first, speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', tier: 2,
    type: 'slime', aspect: 'healer', imagePath: '/slime.png', maxHp: 42,
    atk: 6, spd: 7, aim: 8,
  };
  const combatant = createPartyCombatant(monster, 1);

  assert.deepEqual(combatant, {
    ...monster, id: `monster:${first}`, side: 'party', position: 1, hp: 42, paralysisCharges: 0,
  });
  combatant.hp = 10;
  combatant.paralysisCharges = 2;
  assert.equal(monster.maxHp, 42);
  assert.equal(monster.id, first);
});

test('repeated enemy species have independent combat state and unique stage positions', () => {
  const enemy = {
    speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', type: 'fur', aspect: null,
    imagePath: '/rat.png', maxHp: 80, atk: 3, spd: 5, aim: 2, difficulty: 2,
  };
  const firstEnemy = createEnemyCombatant(enemy, 1, 0);
  const secondEnemy = createEnemyCombatant(enemy, 1, 1);
  const nextStageEnemy = createEnemyCombatant(enemy, 2, 0);

  assert.equal(firstEnemy.id, 'enemy:1:0');
  assert.equal(secondEnemy.id, 'enemy:1:1');
  assert.equal(nextStageEnemy.id, 'enemy:2:0');
  assert.equal(firstEnemy.side, 'enemy');
  assert.equal(firstEnemy.position, 0);
  assert.equal(firstEnemy.tier, 2);
  firstEnemy.hp = 0;
  firstEnemy.paralysisCharges = 3;
  assert.equal(secondEnemy.hp, 80);
  assert.equal(secondEnemy.paralysisCharges, 0);
  assert.equal(enemy.maxHp, 80);
});

test('stage generation selects with replacement and rolls aspects independently', () => {
  const species = [
    { speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 2, type: 'fur', aspect: 'aggressive', imagePath: '/rat.png', baseHp: 81, baseAtk: 3, baseSpd: 5, baseAim: 2 },
    { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', difficulty: 2, type: 'slime', aspect: null, imagePath: '/slime.png', baseHp: 60, baseAtk: 2, baseSpd: 2, baseAim: 3 },
  ];
  const rolls = [0, 0, 0.49, 1 / 3, 0.5];
  let index = 0;
  const enemies = createStage(5, [], species, () => rolls[index++]).enemies;

  assert.deepEqual(enemies.map((enemy) => enemy.speciesId), ['rat', 'rat', 'slime']);
  assert.deepEqual(enemies.map((enemy) => enemy.aspect), ['aggressive', null, null]);
  assert.deepEqual(enemies.map((enemy) => enemy.id), ['enemy:5:0', 'enemy:5:1', 'enemy:5:2']);
  assert.equal(index, 5);
  assert.deepEqual(
    { hp: enemies[0].hp, maxHp: enemies[0].maxHp, atk: enemies[0].atk, spd: enemies[0].spd, aim: enemies[0].aim, tier: enemies[0].tier },
    { hp: 121, maxHp: 121, atk: 4, spd: 7, aim: 3, tier: 2 },
  );
  assert.equal(species[0].baseHp, 81);
});

test('stage generation uses the specified team sizes and rejects an empty catalog', () => {
  const species = [{ speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 1, type: 'fur', aspect: null, imagePath: '/rat.png', baseHp: 80, baseAtk: 3, baseSpd: 5, baseAim: 2 }];
  for (const [stage, count] of [[1, 1], [2, 1], [3, 2], [4, 2], [5, 3], [30, 3]]) {
    const enemies = createStage(stage, [], species, () => 0).enemies;
    assert.equal(enemies.length, count);
    assert.equal(enemies[0].maxHp, Math.floor(80 + stage * 80 * 0.1));
  }
  assert.throws(() => createStage(1, [], []), /No enemy species/);
});

test('stage scaling floors every statistic at the first and last stages', () => {
  const species = [{ speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 4, type: 'fur', aspect: null, imagePath: '/rat.png', baseHp: 9, baseAtk: 0, baseSpd: 1, baseAim: 10 }];
  const firstStage = createStage(1, [], species, () => 0).enemies[0];
  const lastStage = createStage(30, [], species, () => 0).enemies[0];

  assert.deepEqual([firstStage.maxHp, firstStage.atk, firstStage.spd, firstStage.aim], [9, 0, 1, 11]);
  assert.deepEqual([lastStage.maxHp, lastStage.atk, lastStage.spd, lastStage.aim], [36, 0, 4, 40]);
  assert.equal(firstStage.tier, 4);
  assert.equal(lastStage.tier, 4);
});

test('random selection covers each species interval and the aspect boundary', () => {
  const base = { nameEn: 'Enemy', nameEs: 'Enemigo', difficulty: 1, type: 'normal', aspect: 'healer', imagePath: '/enemy.png', baseHp: 10, baseAtk: 1, baseSpd: 1, baseAim: 1 };
  const species = [
    { ...base, speciesId: 'first' },
    { ...base, speciesId: 'second' },
    { ...base, speciesId: 'third' },
  ];
  const rolls = [0, 1 / 3 - Number.EPSILON, 1 / 3, 1 / 3, 1 - Number.EPSILON, 1 - Number.EPSILON];
  let index = 0;
  const enemies = createStage(5, [], species, () => rolls[index++]).enemies;

  assert.deepEqual(enemies.map((enemy) => enemy.speciesId), ['first', 'second', 'third']);
  assert.deepEqual(enemies.map((enemy) => enemy.aspect), ['healer', null, null]);
});

function fixture(context: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'monster-expeditions-'));
  const database = openDatabase(join(directory, 'test.sqlite'), 'test');
  context.after(() => {
    if (database.open) database.close();
    rmSync(directory, { recursive: true, force: true });
  });
  runMigrations(database);
  const addEggType = database.prepare('INSERT INTO egg_types VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (let tier = 1; tier <= 4; tier++) addEggType.run(tier, `/eggs/${tier}.png`, tier * 10, tier * 9, tier * 8, tier * 7, tier * 6, tier * 5);

  const addUser = database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 0, 0, 0, 1)');
  addUser.run(user, 'first', 'first@example.invalid', 'First');
  addUser.run(other, 'second', 'second@example.invalid', 'Second');
  database.prepare(`INSERT INTO player_progress
    (user_id, monster_capacity_level, egg_capacity_level, incubation_speed_level,
     highest_expedition_difficulty, starters_granted_at, max_party_size)
    VALUES (?, 0, 0, 0, 2, NULL, 1)`).run(user);
  database.prepare(`INSERT INTO monster_species
    (id, tier, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path, name_en, name_es)
    VALUES ('slime', 2, 'slime', 'healer', 50, 5, 4, 3, '/slime.png', 'Slime', 'Baba')`).run();
  const addMonster = database.prepare(`INSERT INTO monsters
    (id, user_id, species_id, max_hp, atk, spd, aim, tired_until, created_at)
    VALUES (?, ?, 'slime', ?, ?, ?, ?, ?, 1)`);
  addMonster.run(first, user, 42, 6, 7, 8, 1000);
  addMonster.run(second, user, 80, 9, 10, 11, 0);
  addMonster.run(foreign, other, 99, 12, 13, 14, 0);
  return database;
}

test('simultaneous expeditions on independent connections commit fatigue only once', { timeout: 15000 }, async (context) => {
  const database = fixture(context);
  database.prepare('UPDATE player_progress SET max_party_size = 3 WHERE user_id = ?').run(user);
  database.prepare('UPDATE monsters SET atk = 1000, spd = 100, tired_until = 0 WHERE user_id = ?').run(user);
  database.prepare(`INSERT INTO enemy_species
    (id, difficulty, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path, name_en, name_es)
    VALUES ('enemy', 1, 'normal', NULL, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo')`).run();
  const databasePath = (database.pragma('database_list') as Array<{ name: string; file: string }>).find((entry) => entry.name === 'main')?.file;
  assert.ok(databasePath);
  const databaseModule = new URL('../dist/database/database.js', import.meta.url).href;
  const serviceModule = new URL('../dist/services/expeditions.js', import.meta.url).href;
  const source = `
    import { openDatabase } from ${JSON.stringify(databaseModule)};
    import { startExpedition } from ${JSON.stringify(serviceModule)};
    const [path, user, first, second] = process.argv.slice(1);
    const database = openDatabase(path, 'test');
    process.stdout.write('ready\\n');
    process.stdin.once('data', () => {
      try {
        let held = false;
        const result = startExpedition(database, user, [first, second], 1, () => {
          if (!held) {
            held = true;
            process.stdout.write('locked\\n');
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
          }
          return 0;
        });
        console.log(JSON.stringify(result.outcome === 'completed' ? { outcome: result.outcome, fatigue: result.fatigue } : { outcome: result.outcome }));
      } catch (error) {
        console.log(JSON.stringify({ outcome: 'error', code: error.code }));
      } finally {
        database.close();
      }
    });
  `;
  const workers = [0, 1].map(() => spawn(process.execPath, ['--input-type=module', '-e', source, databasePath, user, first, second], { stdio: ['pipe', 'pipe', 'pipe'] }));
  context.after(() => { for (const worker of workers) if (worker.exitCode === null) worker.kill(); });
  const outputs = ['', ''];
  const ready = workers.map((worker, index) => new Promise<void>((resolve, reject) => {
    worker.on('error', reject);
    worker.stdout.on('data', (chunk: Buffer) => {
      outputs[index] += chunk.toString();
      if (outputs[index].includes('ready\n')) resolve();
    });
    worker.once('close', (code) => { if (code !== 0) reject(new Error(`Worker exited with ${code}`)); });
  }));
  const finished = workers.map((worker) => new Promise<number | null>((resolve, reject) => {
    worker.once('error', reject);
    worker.once('close', resolve);
  }));
  await Promise.all(ready);
  for (const worker of workers) worker.stdin.end('go');
  assert.deepEqual(await Promise.all(finished), [0, 0]);
  const results = outputs.map((output) => JSON.parse(output.trim().split('\n').at(-1)!) as {
    outcome: string; fatigue?: Array<{ monsterId: string; tiredUntil: number }>;
  });
  assert.deepEqual(results.map((result) => result.outcome).sort(), ['completed', 'monster_unavailable']);
  assert.equal(outputs.filter((output) => output.includes('locked\n')).length, 1);
  const winner = results.find((result) => result.outcome === 'completed');
  assert.ok(winner?.fatigue);
  const saved = database.prepare('SELECT id, tired_until AS tiredUntil FROM monsters WHERE user_id = ? ORDER BY id').all(user);
  assert.deepEqual(saved, winner.fatigue.map((entry) => ({ id: entry.monsterId, tiredUntil: entry.tiredUntil })));
  assert.equal(database.prepare('SELECT mushrooms FROM users WHERE id = ?').pluck().get(user), 120);
  assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE user_id = ?').pluck().get(user), 4);
});

test('victory respects egg capacity, difficulty tiers and incubation upgrades', (context) => {
  const database = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  database.prepare('UPDATE player_progress SET highest_expedition_difficulty = 4, incubation_speed_level = 2 WHERE user_id = ?').run(user);
  database.prepare('UPDATE monsters SET atk = 1000, spd = 100, tired_until = 0 WHERE id = ?').run(first);
  const addEnemy = database.prepare(`INSERT INTO enemy_species VALUES (?, ?, 'normal', NULL, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo')`);
  for (let tier = 1; tier <= 4; tier++) addEnemy.run(`enemy${tier}`, tier);
  const addEgg = database.prepare('INSERT INTO eggs VALUES (?, ?, 1, 0, 0)');
  for (let difficulty = 1; difficulty <= 4; difficulty++) {
    database.prepare('DELETE FROM eggs WHERE user_id = ?').run(user);
    database.prepare('UPDATE monsters SET tired_until = 0 WHERE id = ?').run(first);
    database.prepare('UPDATE player_progress SET egg_capacity_level = ? WHERE user_id = ?').run(difficulty === 1 ? 3 : 0, user);
    const existing = difficulty === 1 ? 0 : difficulty === 2 ? 3 : difficulty === 3 ? 4 : 2;
    for (let index = 0; index < existing; index++) addEgg.run(`00000000-0000-4000-8000-0000000000${index + 10}`, user);
    const result = startExpedition(database, user, [first], difficulty, () => 0);
    if (result.outcome !== 'completed') throw new Error('Expected a completed expedition.');
    const received = difficulty === 1 ? 10 : 4 - existing;
    assert.deepEqual(result.rewards.eggs, { tier: difficulty, obtained: 10, received, lost: 10 - received });
    const eggs = database.prepare('SELECT tier, created_at, ready_at FROM eggs WHERE user_id = ? AND created_at = 1000').all(user);
    assert.deepEqual(eggs, Array.from({ length: received }, () => ({ tier: difficulty, created_at: 1000, ready_at: 1000 + difficulty * 8 * 60_000 })));
  }
});

test('concurrent expeditions with different monsters share egg capacity safely', { timeout: 15000 }, async (context) => {
  const database = fixture(context);
  database.prepare('UPDATE monsters SET atk = 1000, spd = 100, tired_until = 0 WHERE user_id = ?').run(user);
  database.prepare(`INSERT INTO enemy_species VALUES ('enemy', 1, 'normal', NULL, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo')`).run();
  const databasePath = (database.pragma('database_list') as Array<{ name: string; file: string }>).find((entry) => entry.name === 'main')?.file;
  assert.ok(databasePath);
  const databaseModule = new URL('../dist/database/database.js', import.meta.url).href;
  const serviceModule = new URL('../dist/services/expeditions.js', import.meta.url).href;
  const source = `
    import { openDatabase } from ${JSON.stringify(databaseModule)};
    import { startExpedition } from ${JSON.stringify(serviceModule)};
    const [path, user, monster] = process.argv.slice(1);
    const database = openDatabase(path, 'test');
    process.stdout.write('ready\\n');
    process.stdin.once('data', () => {
      try {
        let held = false;
        const result = startExpedition(database, user, [monster], 1, () => {
          if (!held) { held = true; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
          return 0;
        });
        console.log(JSON.stringify(result.outcome === 'completed' ? { outcome: result.outcome, rewards: result.rewards } : result));
      } catch (error) { console.log(JSON.stringify({ outcome: 'error', message: error.message })); }
      finally { database.close(); }
    });
  `;
  const workers = [first, second].map((id) => spawn(process.execPath, ['--input-type=module', '-e', source, databasePath, user, id], { stdio: ['pipe', 'pipe', 'pipe'] }));
  context.after(() => { for (const worker of workers) if (worker.exitCode === null) worker.kill(); });
  const outputs = ['', ''];
  const ready = workers.map((worker, index) => new Promise<void>((resolve, reject) => {
    worker.on('error', reject);
    worker.stdout.on('data', (chunk: Buffer) => {
      outputs[index] += chunk.toString();
      if (outputs[index].includes('ready\n')) resolve();
    });
  }));
  const finished = workers.map((worker) => new Promise<number | null>((resolve, reject) => {
    worker.once('error', reject);
    worker.once('close', resolve);
  }));
  await Promise.all(ready);
  for (const worker of workers) worker.stdin.end('go');
  assert.deepEqual(await Promise.all(finished), [0, 0]);
  const results = outputs.map((output) => JSON.parse(output.trim().split('\n').at(-1)!) as { outcome: string; rewards: { eggs: { received: number; lost: number } } });
  assert.deepEqual(results.map((result) => result.outcome), ['completed', 'completed']);
  assert.deepEqual(results.map((result) => result.rewards.eggs.received).sort((a, b) => a - b), [0, 4]);
  assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE user_id = ?').pluck().get(user), 4);
  assert.equal(database.prepare('SELECT mushrooms FROM users WHERE id = ?').pluck().get(user), 120);
});

test('tier 1 with an aspect adds thirty seconds to fatigue', (context) => {
  const database = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  database.prepare("UPDATE monster_species SET tier = 1, aspect = 'gatherer' WHERE id = 'slime'").run();
  database.prepare('UPDATE monsters SET atk = 1000, spd = 100 WHERE id = ?').run(first);
  database.prepare(`INSERT INTO enemy_species VALUES ('enemy', 1, 'normal', NULL, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo')`).run();
  const result = startExpedition(database, user, [first], 1, () => 0);
  if (result.outcome !== 'completed') throw new Error('Expected a completed expedition.');
  assert.equal(result.fatigue[0].tiredUntil, 451000);
  assert.equal(result.rewards.resources.mushrooms, 120);
});

test('motherly bonuses are saved before applying available egg capacity', (context) => {
  const database = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  database.prepare("UPDATE monster_species SET aspect = 'motherly' WHERE id = 'slime'").run();
  database.prepare('UPDATE player_progress SET max_party_size = 3, egg_capacity_level = 6 WHERE user_id = ?').run(user);
  database.prepare('UPDATE monsters SET atk = 1000, spd = 100 WHERE user_id = ?').run(user);
  database.prepare(`INSERT INTO enemy_species VALUES ('enemy', 1, 'normal', NULL, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo')`).run();
  const result = startExpedition(database, user, [first, second], 1, () => 0);
  if (result.outcome !== 'completed') throw new Error('Expected a completed expedition.');
  assert.deepEqual(result.rewards.eggs, { tier: 1, obtained: 20, received: 20, lost: 0 });
  assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE user_id = ?').pluck().get(user), 20);
});

for (const failure of ['resource_abort', 'resource_ignore', 'egg_abort', 'egg_ignore', 'fatigue_abort', 'fatigue_ignore', 'overflow', 'missing_catalog']) {
  test(`expedition ${failure} rolls back resources, eggs and fatigue`, (context) => {
    const database = fixture(context);
    context.mock.method(Date, 'now', () => 1000);
    database.prepare('UPDATE monsters SET atk = 1000, spd = 100 WHERE id = ?').run(first);
    database.prepare(`INSERT INTO enemy_species VALUES ('enemy', 1, 'normal', NULL, 1, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo')`).run();
    if (failure === 'overflow') database.prepare('UPDATE users SET mushrooms = ? WHERE id = ?').run(Number.MAX_SAFE_INTEGER, user);
    if (failure === 'missing_catalog') database.prepare('DELETE FROM egg_types WHERE tier = 4').run();
    if (failure.includes('_abort') || failure.includes('_ignore')) {
      const action = failure.endsWith('_abort') ? "RAISE(ABORT, 'test failure')" : 'RAISE(IGNORE)';
      const target = failure.startsWith('resource') ? 'UPDATE OF mushrooms ON users' : failure.startsWith('egg') ? 'INSERT ON eggs' : 'UPDATE OF tired_until ON monsters';
      const condition = failure.startsWith('egg') ? 'WHEN (SELECT count(*) FROM eggs) >= 1' : '';
      database.exec(`CREATE TRIGGER fail_write BEFORE ${target} ${condition} BEGIN SELECT ${action}; END`);
    }
    const snapshot = () => ['users', 'eggs', 'monsters'].map((table) => database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
    const before = snapshot();
    assert.throws(() => startExpedition(database, user, [first], 1, () => 0));
    assert.deepEqual(snapshot(), before);
    assert.equal(database.inTransaction, false);
  });
}

test('completed victory saves rewards and aspect-based fatigue atomically', (context) => {
  const database = fixture(context);
  let now = 1000;
  context.mock.method(Date, 'now', () => now);
  database.prepare('UPDATE player_progress SET max_party_size = 3 WHERE user_id = ?').run(user);
  database.prepare(`INSERT INTO monster_species
    (id, tier, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path, name_en, name_es)
    VALUES ('rat', 3, 'normal', NULL, 10, 1, 1, 1, '/rat.png', 'Rat', 'Rata')`).run();
  database.prepare('UPDATE monsters SET species_id = ?, atk = 1000, spd = 100 WHERE id = ?').run('rat', second);
  database.prepare('UPDATE monsters SET atk = 1000, spd = 100 WHERE id = ?').run(first);
  database.prepare(`INSERT INTO enemy_species
    (id, difficulty, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path, name_en, name_es)
    VALUES ('enemy', 1, 'normal', NULL, 10, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo')`).run();
  const beforeMonsters = database.prepare('SELECT * FROM monsters ORDER BY id').all() as Array<Record<string, unknown>>;
  const beforeProgress = database.prepare('SELECT * FROM player_progress').all();

  const result = startExpedition(database, user, [second, first], 1, () => { now = 2000; return 0; });
  assert.equal(result.outcome, 'completed');
  if (result.outcome !== 'completed') throw new Error('Expected a completed expedition.');
  assert.equal(result.victory, true);
  assert.equal(result.stagesReached, 30);
  assert.deepEqual(result.fatigue, [
    { monsterId: second, tiredUntil: 902000 },
    { monsterId: first, tiredUntil: 902000 },
  ]);
  assert.equal(result.party[0].id, `monster:${second}`);
  assert.equal('tiredUntil' in result.party[0], false);
  const afterMonsters = database.prepare('SELECT * FROM monsters ORDER BY id').all() as Array<Record<string, unknown>>;
  assert.deepEqual(afterMonsters, beforeMonsters.map((monster) => {
    if (monster.id === first) return { ...monster, tired_until: 902000 };
    if (monster.id === second) return { ...monster, tired_until: 902000 };
    return monster;
  }));
  assert.deepEqual(result.rewards, { resources: { crystals: 0, mushrooms: 60, souls: 60 }, eggs: { tier: 1, obtained: 10, received: 4, lost: 6 } });
  assert.deepEqual(database.prepare('SELECT crystals, mushrooms, souls FROM users WHERE id = ?').get(user), result.rewards.resources);
  assert.equal(database.prepare('SELECT count(*) FROM eggs WHERE user_id = ?').pluck().get(user), 4);
  assert.deepEqual(database.prepare('SELECT * FROM player_progress').all(), beforeProgress);
  assert.equal(startExpedition(database, user, [first], 1, () => 0).outcome, 'monster_unavailable');
});

test('completed defeat still applies fatigue to every participant', (context) => {
  const database = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  database.prepare('UPDATE player_progress SET max_party_size = 3 WHERE user_id = ?').run(user);
  database.prepare(`INSERT INTO enemy_species
    (id, difficulty, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path, name_en, name_es)
    VALUES ('enemy', 1, 'normal', NULL, 100, 1000, 100, 0, '/enemy.png', 'Enemy', 'Enemigo')`).run();

  const result = startExpedition(database, user, [first, second], 1, () => 0);
  if (result.outcome !== 'completed') throw new Error('Expected a completed expedition.');
  assert.equal(result.victory, false);
  assert.equal(result.fatigue.length, 2);
  assert.deepEqual(database.prepare('SELECT tired_until FROM monsters WHERE user_id = ? ORDER BY id').all(user), [
    { tired_until: 901000 }, { tired_until: 901000 },
  ]);
  assert.deepEqual(result.rewards, { resources: { crystals: 0, mushrooms: 4, souls: 0 }, eggs: { tier: 1, obtained: 0, received: 0, lost: 0 } });
});

test('unavailable teams, empty catalogs, round limits and simulation errors do not apply fatigue', (context) => {
  const database = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  const before = database.prepare('SELECT * FROM monsters ORDER BY id').all();

  assert.equal(startExpedition(database, user, [foreign], 1, () => 0).outcome, 'monster_unavailable');
  assert.equal(startExpedition(database, user, [first], 1, () => 0).outcome, 'no_enemies');
  database.prepare(`INSERT INTO enemy_species
    (id, difficulty, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path, name_en, name_es)
    VALUES ('enemy', 1, 'normal', NULL, 100, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo')`).run();
  database.prepare('UPDATE monsters SET atk = 0 WHERE id = ?').run(first);
  const beforeSimulation = database.prepare('SELECT * FROM monsters ORDER BY id').all();
  assert.equal(startExpedition(database, user, [first], 1, () => 0).outcome, 'round_limit');
  assert.throws(() => startExpedition(database, user, [first], 1, () => { throw new Error('Random failure.'); }), /Random failure/);
  assert.deepEqual(database.prepare('SELECT * FROM monsters ORDER BY id').all(), beforeSimulation);
  assert.equal((before[0] as { tired_until: number }).tired_until, 1000);
  assert.equal(database.inTransaction, false);
});

for (const action of ['ABORT', 'IGNORE']) {
  test(`fatigue update ${action} rolls back previously updated participants`, (context) => {
    const database = fixture(context);
    context.mock.method(Date, 'now', () => 1000);
    database.prepare('UPDATE player_progress SET max_party_size = 3 WHERE user_id = ?').run(user);
    database.prepare('UPDATE monsters SET atk = 1000, spd = 100 WHERE user_id = ?').run(user);
    database.prepare(`INSERT INTO enemy_species
      (id, difficulty, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path, name_en, name_es)
      VALUES ('enemy', 1, 'normal', NULL, 10, 0, 1, 0, '/enemy.png', 'Enemy', 'Enemigo')`).run();
    const triggerAction = action === 'ABORT' ? "RAISE(ABORT, 'test failure')" : 'RAISE(IGNORE)';
    database.exec(`CREATE TRIGGER fail_second_fatigue BEFORE UPDATE OF tired_until ON monsters
      WHEN OLD.id = '${second}' BEGIN SELECT ${triggerAction}; END`);
    const before = database.prepare('SELECT * FROM monsters ORDER BY id').all();

    assert.throws(() => startExpedition(database, user, [first, second], 1, () => 0));
    assert.deepEqual(database.prepare('SELECT * FROM monsters ORDER BY id').all(), before);
    assert.equal(database.inTransaction, false);
  });
}

test('stage initial formations are independent snapshots and never change stored monsters', (context) => {
  const database = fixture(context);
  const monster = getExpeditionMonsters(database, user, [first])[0];
  if (!monster) throw new Error('Expected owned monster.');
  const partyMember = createPartyCombatant(monster, 0);
  partyMember.hp = 12;
  partyMember.paralysisCharges = 2;
  const species = [{ speciesId: 'rat', nameEn: 'Rat', nameEs: 'Rata', difficulty: 2, type: 'fur', aspect: null, imagePath: '/rat.png', baseHp: 80, baseAtk: 3, baseSpd: 5, baseAim: 2 }];
  const before = database.prepare('SELECT * FROM monsters ORDER BY id').all();

  const stage = createStage(3, [partyMember], species, () => 0);
  assert.equal(stage.number, 3);
  assert.equal(stage.initialParty[0].hp, 12);
  assert.equal(stage.initialParty[0].paralysisCharges, 2);
  assert.equal(stage.initialParty[0].position, 0);
  assert.deepEqual(stage.initialEnemies, stage.enemies);
  assert.deepEqual(stage.initialEnemies.map((enemy) => enemy.id), ['enemy:3:0', 'enemy:3:1']);
  assert.equal(stage.initialEnemies[0].hp, 104);
  assert.equal(stage.initialEnemies[0].tier, 2);

  partyMember.hp = 0;
  partyMember.paralysisCharges = 0;
  stage.enemies[0].hp = 0;
  stage.enemies[0].paralysisCharges = 1;
  assert.equal(stage.initialParty[0].hp, 12);
  assert.equal(stage.initialParty[0].paralysisCharges, 2);
  assert.equal(stage.initialEnemies[0].hp, 104);
  assert.equal(stage.initialEnemies[0].paralysisCharges, 0);
  assert.deepEqual(database.prepare('SELECT * FROM monsters ORDER BY id').all(), before);
});

test('enemy catalog returns only species of the chosen difficulty and their base data', (context) => {
  const database = fixture(context);
  const addEnemy = database.prepare(`INSERT INTO enemy_species
    (id, difficulty, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path, name_en, name_es)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  addEnemy.run('rat', 1, 'fur', null, 80, 3, 5, 2, '/rat.png', 'Rat', 'Rata');
  addEnemy.run('ghost', 2, 'normal', 'hazardous', 90, 8, 6, 4, '/ghost.png', 'Ghost', 'Fantasma');
  addEnemy.run('slime', 2, 'slime', 'healer', 60, 2, 2, 3, '/slime.png', 'Slime', 'Baba');

  assert.deepEqual(getExpeditionEnemies(database, 2), {
    outcome: 'available',
    enemies: [
      { speciesId: 'ghost', nameEn: 'Ghost', nameEs: 'Fantasma', difficulty: 2, type: 'normal', aspect: 'hazardous', imagePath: '/ghost.png', baseHp: 90, baseAtk: 8, baseSpd: 6, baseAim: 4 },
      { speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', difficulty: 2, type: 'slime', aspect: 'healer', imagePath: '/slime.png', baseHp: 60, baseAtk: 2, baseSpd: 2, baseAim: 3 },
    ],
  });
  const easy = getExpeditionEnemies(database, 1);
  assert.equal(easy.outcome, 'available');
  if (easy.outcome !== 'available') throw new Error('Expected enemy species.');
  assert.equal(easy.enemies[0].aspect, null);
  assert.equal(easy.enemies[0].speciesId, 'rat');
});

test('an empty difficulty returns no enemies without modifying player data', (context) => {
  const database = fixture(context);
  const beforeProgress = database.prepare('SELECT * FROM player_progress').all();
  const beforeMonsters = database.prepare('SELECT * FROM monsters ORDER BY id').all();

  assert.deepEqual(getExpeditionEnemies(database, 4), { outcome: 'no_enemies' });
  assert.deepEqual(database.prepare('SELECT * FROM player_progress').all(), beforeProgress);
  assert.deepEqual(database.prepare('SELECT * FROM monsters ORDER BY id').all(), beforeMonsters);
});

test('stage generation uses only the species returned for the selected difficulty', (context) => {
  const database = fixture(context);
  const addEnemy = database.prepare(`INSERT INTO enemy_species
    (id, difficulty, type, aspect, base_hp, base_atk, base_spd, base_aim, image_path, name_en, name_es)
    VALUES (?, ?, 'fur', NULL, 10, 1, 1, 1, '/enemy.png', 'Enemy', 'Enemigo')`);
  addEnemy.run('easy', 1);
  addEnemy.run('hard', 4);
  const before = database.prepare('SELECT * FROM enemy_species ORDER BY id').all();
  const catalog = getExpeditionEnemies(database, 4);
  if (catalog.outcome !== 'available') throw new Error('Expected enemy species.');

  const stage = createStage(5, [], catalog.enemies, () => 0);
  assert.deepEqual(stage.enemies.map((enemy) => enemy.speciesId), ['hard', 'hard', 'hard']);
  assert.deepEqual(stage.enemies.map((enemy) => enemy.tier), [4, 4, 4]);
  assert.deepEqual(database.prepare('SELECT * FROM enemy_species ORDER BY id').all(), before);
});

test('expedition progress reads the selected player and reports missing progress', (context) => {
  const database = fixture(context);

  assert.deepEqual(getExpeditionProgress(database, user), {
    maxPartySize: 1, highestExpeditionDifficulty: 2,
  });
  assert.equal(getExpeditionProgress(database, other), undefined);
  assert.equal(getExpeditionProgress(database, missing), undefined);
});

test('expedition monster reads preserve selection order and hide missing or foreign instances', (context) => {
  const database = fixture(context);

  assert.deepEqual(getExpeditionMonsters(database, user, [second, foreign, first, missing]), [
    {
      id: second, speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', tier: 2,
      type: 'slime', aspect: 'healer', imagePath: '/slime.png', maxHp: 80,
      atk: 9, spd: 10, aim: 11, tiredUntil: 0,
    },
    undefined,
    {
      id: first, speciesId: 'slime', nameEn: 'Slime', nameEs: 'Baba', tier: 2,
      type: 'slime', aspect: 'healer', imagePath: '/slime.png', maxHp: 42,
      atk: 6, spd: 7, aim: 8, tiredUntil: 1000,
    },
    undefined,
  ]);
  assert.deepEqual(getExpeditionMonsters(database, user, []), []);
});

test('valid expedition teams retain formation and respect fatigue at the current instant', (context) => {
  const database = fixture(context);
  context.mock.method(Date, 'now', () => 1000);
  database.prepare('UPDATE player_progress SET max_party_size = 3 WHERE user_id = ?').run(user);

  const result = validateExpeditionTeam(database, user, [second, first], 2);
  assert.equal(result.outcome, 'valid');
  if (result.outcome !== 'valid') throw new Error('Expected a valid team.');
  assert.deepEqual(result.party.map((monster) => monster.id), [second, first]);
  assert.equal(result.difficulty, 2);
  assert.equal(validateExpeditionTeam(database, user, [second], 1).outcome, 'valid');
  database.prepare('UPDATE player_progress SET highest_expedition_difficulty = 4 WHERE user_id = ?').run(user);
  assert.equal(validateExpeditionTeam(database, user, [second], 4).outcome, 'valid');
});

test('invalid expedition input is rejected before reading player progress', (context) => {
  const database = fixture(context);
  for (const ids of [null, 'bad', [], [first, first], [third, third.toUpperCase()], ['bad'], [first, second, foreign, missing], [123]]) {
    assert.equal(validateExpeditionTeam(database, other, ids, 1).outcome, 'invalid_input');
  }
  for (const difficulty of [null, '1', 0, 5, 1.5, NaN, Infinity]) {
    assert.equal(validateExpeditionTeam(database, other, [first], difficulty).outcome, 'invalid_input');
  }
});

test('the maximum team size and unlocked difficulty allow a full ordered team', (context) => {
  const database = fixture(context);
  context.mock.method(Date, 'now', () => 1001);
  database.prepare('UPDATE player_progress SET max_party_size = 3, highest_expedition_difficulty = 4 WHERE user_id = ?').run(user);
  database.prepare(`INSERT INTO monsters
    (id, user_id, species_id, max_hp, atk, spd, aim, tired_until, created_at)
    VALUES (?, ?, 'slime', 50, 5, 4, 3, 0, 1)`).run(third, user);

  const result = validateExpeditionTeam(database, user, [third, first, second], 4);
  assert.equal(result.outcome, 'valid');
  if (result.outcome !== 'valid') throw new Error('Expected a valid team.');
  assert.deepEqual(result.party.map((monster) => monster.id), [third, first, second]);
});

test('team validation checks limits, ownership, fatigue and missing progress without writes', (context) => {
  const database = fixture(context);
  context.mock.method(Date, 'now', () => 999);
  const beforeProgress = database.prepare('SELECT * FROM player_progress').all();
  const beforeMonsters = database.prepare('SELECT * FROM monsters ORDER BY id').all();

  assert.equal(validateExpeditionTeam(database, user, [first, second], 1).outcome, 'party_size_exceeded');
  assert.equal(validateExpeditionTeam(database, user, [second], 3).outcome, 'difficulty_locked');
  assert.equal(validateExpeditionTeam(database, user, [first], 1).outcome, 'monster_unavailable');
  assert.equal(validateExpeditionTeam(database, user, [foreign], 1).outcome, 'monster_unavailable');
  assert.equal(validateExpeditionTeam(database, user, [missing], 1).outcome, 'monster_unavailable');
  assert.throws(() => validateExpeditionTeam(database, other, [foreign], 1), /Player progress is missing/);
  assert.deepEqual(database.prepare('SELECT * FROM player_progress').all(), beforeProgress);
  assert.deepEqual(database.prepare('SELECT * FROM monsters ORDER BY id').all(), beforeMonsters);
});
