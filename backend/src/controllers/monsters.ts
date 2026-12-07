import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { getMonsterDetail } from '../services/monsters.ts';


export function createMonsterController(database: Database.Database) {
  
  

  function detail(req: Request, res: Response): void {
    const userId = res.locals.authenticatedUserId as string;
    const detail = getMonsterDetail(database, userId, req.params.id as string);

    if (!detail) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Monster not found.' } });
      return;
    }

    res.json(detail);
  }




  return { detail };
}
