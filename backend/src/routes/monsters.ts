import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import type Database from 'better-sqlite3';
import { requireAuthenticatedUser } from '../session-middleware.ts';
import { createMonsterController } from '../controllers/monsters.ts';

export function createMonsterRouter(database: Database.Database, sessionMiddleware: ExpressRouter): Router {
  const router = Router();
  const controller = createMonsterController(database);


  
  router.use(sessionMiddleware); // first use the session middleware (will reject of no session)



  // [ GET ] ----------------------------------------
  router.get('/:id', requireAuthenticatedUser(database), controller.detail);

  return router;
}
