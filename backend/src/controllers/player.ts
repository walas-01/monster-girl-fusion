import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { getPlayerMonsters, getPlayerSummary } from '../services/player.ts';


export function createPlayerController(database: Database.Database) {






  function summary(req: Request, res: Response): void { // GET summary
    const userId = res.locals.authenticatedUserId as string;
    res.json(getPlayerSummary(database, userId));
  }





  function monsters(req: Request, res: Response): void {
    const userId = res.locals.authenticatedUserId as string;
    res.json({ monsters: getPlayerMonsters(database, userId) });
  }

  return { summary, monsters };
}
