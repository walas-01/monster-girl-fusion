import type { ErrorRequestHandler, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { discardEgg, EggError, getPlayerEggs, hatchEgg } from '../services/eggs.ts';

export function createEggController(database: Database.Database) {
  function readEggId(req: Request, res: Response): string | null {
    const id = req.params.id as string;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'A valid egg ID is required.' } });
      return null;
    }
    return id;
  }

  function list(req: Request, res: Response): void { // ------ GET all player eggs
    const userId = res.locals.authenticatedUserId as string;
    res.json(getPlayerEggs(database, userId));
  }

  function hatch(req: Request, res: Response): void { // ------ POST hatch an egg by id
    const id = readEggId(req, res);
    if (!id) return;
    const userId = res.locals.authenticatedUserId as string;
    res.json({ monster: hatchEgg(database, userId, id) });
  }

  function discard(req: Request, res: Response): void { // ------ POST discard an egg by id
    const id = readEggId(req, res);
    if (!id) return;
    const userId = res.locals.authenticatedUserId as string;
    res.json({ resources: discardEgg(database, userId, id) });
  }

  return { list, hatch, discard };
}


// -------------------------------------------------------------------------- [ ERROR handler ]

export const handleEggError: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent || !(error instanceof EggError)) {
    next(error);
    return;
  }
  if (error.code === 'EGG_NOT_FOUND') {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Egg not found.' } });
  } else if (error.code === 'NOT_READY') {
    res.status(409).json({ error: { code: 'EGG_NOT_READY', message: 'Egg is not ready.' } });
  } else if (error.code === 'MONSTER_CAPACITY_FULL') {
    res.status(409).json({ error: { code: 'MONSTER_CAPACITY_FULL', message: 'Monster capacity is full.' } });
  } else if (error.code === 'CATALOG_UNAVAILABLE' || error.code === 'NO_ELIGIBLE_SPECIES') {
    res.status(503).json({ error: { code: error.code, message: 'Egg hatching data is unavailable.' } });
  } else {
    next(error);
  }
};
