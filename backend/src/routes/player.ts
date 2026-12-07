import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import type Database from 'better-sqlite3';
import { requireAuthenticatedUser } from '../session-middleware.ts';
import { createPlayerController } from '../controllers/player.ts';





// --- [GET]
 
export function createPlayerRouter(database: Database.Database, sessionMiddleware: ExpressRouter): Router {
  const router = Router();

  const controller = createPlayerController(database);

  router.use(sessionMiddleware);

  // To controllers
  router.get('/summary', requireAuthenticatedUser(database), controller.summary);
  router.get('/monsters', requireAuthenticatedUser(database), controller.monsters);
  //router.get('/info', requireAuthenticatedUser(database), controller.summary); [for example]

  return router;
}
