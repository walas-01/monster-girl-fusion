import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { startExpedition } from '../services/expeditions.ts';





export function createExpeditionController(database: Database.Database) {




  function start(req: Request, res: Response): void { // ------------------ POST make an expedition
    const userId = res.locals.authenticatedUserId as string;
    const body = req.body as { monsterIds: unknown; difficulty: unknown };
    const result = startExpedition(database, userId, body.monsterIds, body.difficulty);

    if (result.outcome === 'invalid_input') {
      res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'A valid team and difficulty are required.' } });
      return;
    }
    if (result.outcome === 'party_size_exceeded') {
      res.status(409).json({ error: { code: 'PARTY_SIZE_EXCEEDED', message: 'The team exceeds the allowed size.' } });
      return;
    }
    if (result.outcome === 'difficulty_locked') {
      res.status(409).json({ error: { code: 'DIFFICULTY_LOCKED', message: 'This difficulty is not unlocked.' } });
      return;
    }
    if (result.outcome === 'monster_unavailable') {
      res.status(409).json({ error: { code: 'MONSTER_UNAVAILABLE', message: 'A selected monster is unavailable.' } });
      return;
    }
    if (result.outcome === 'no_enemies') {
      res.status(422).json({ error: { code: 'NO_ENEMIES', message: 'No enemies are available for this difficulty.' } });
      return;
    }
    if (result.outcome === 'round_limit') {
      res.status(500).json({ error: { code: 'EXPEDITION_ROUND_LIMIT', message: 'The expedition exceeded the round limit.' } });
      return;
    }

    res.json(result);
  }

  return { start };
}
