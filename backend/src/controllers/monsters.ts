import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { fuseMonsters, getMonsterDetail } from '../services/monsters.ts';


export function createMonsterController(database: Database.Database) {
  
  
  // ------------------------------------------------------------------ [ GET ]  details
  function detail(req: Request, res: Response): void {
    const userId = res.locals.authenticatedUserId as string;
    const detail = getMonsterDetail(database, userId, req.params.id as string);

    if (!detail) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Monster not found.' } });
      return;
    }

    res.json(detail);
  }




  // ------------------------------------------------------------------ [ POST ]  fusion

  function fusion(req: Request, res: Response): void {
    const userId = res.locals.authenticatedUserId as string;
    const { firstMonsterId, secondMonsterId } = req.body as { firstMonsterId: string; secondMonsterId: string };
    const result = fuseMonsters(database, userId, firstMonsterId, secondMonsterId);
    if (result.outcome === 'not_found') {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Monster not found.' } });
      return;
    }
    if (result.outcome === 'same_species') {
      res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Monsters must have different species.' } });
      return;
    }
    res.json(result);
  }

  return { detail, fusion };
}
