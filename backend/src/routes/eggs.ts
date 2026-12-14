import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import type Database from 'better-sqlite3';
import type { AuthSettings } from '../auth.ts';
import { createEggController, handleEggError } from '../controllers/eggs.ts';
import { handleRequestError, requireAuthenticatedUser, requireMutation } from '../session-middleware.ts';

export function createEggRouter(database: Database.Database, sessionMiddleware: ExpressRouter, settings: AuthSettings): Router {
  const router = Router();
  const controller = createEggController(database);

  router.use(sessionMiddleware); // session middleware


  // [ GET ] ---------------------------------------
  router.get('/', requireAuthenticatedUser(database), controller.list);


  
  // [ POST ] ---------------------------------------
  router.post('/:id/hatch', requireMutation(settings), requireAuthenticatedUser(database), controller.hatch);
  router.post('/:id/discard', requireMutation(settings), requireAuthenticatedUser(database), controller.discard);


  router.use(handleEggError);
  router.use(handleRequestError);
  return router;
}
