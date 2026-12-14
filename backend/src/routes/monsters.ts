import { Router, json } from 'express';
import type { RequestHandler, Router as ExpressRouter } from 'express';
import type Database from 'better-sqlite3';
import type { AuthSettings } from '../auth.ts';
import { handleRequestError, requireAuthenticatedUser, requireMutation } from '../session-middleware.ts';
import { createMonsterController } from '../controllers/monsters.ts';
import { AuthError } from '../services/auth.ts';

export function createMonsterRouter(database: Database.Database, sessionMiddleware: ExpressRouter, settings: AuthSettings): Router {
  const router = Router();
  const controller = createMonsterController(database);


  
  router.use(sessionMiddleware); // first use the session middleware (will reject if no session)



  // [ GET ] ----------------------------------------
  router.get('/:id', requireAuthenticatedUser(database), controller.detail);




  
  const parseJson = json({ limit: '16kb', strict: true });
  const requireFusionBody: RequestHandler = (req, res, next) => {
    if (!req.is('application/json')) {
      next(new AuthError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.'));
      return;
    }
    parseJson(req, res, error => {
      if (error) return next(error);
      const body: unknown = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).length !== 2 || !('firstMonsterId' in body) || !('secondMonsterId' in body) ||
        typeof body.firstMonsterId !== 'string' || typeof body.secondMonsterId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.firstMonsterId) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.secondMonsterId) ||
        body.firstMonsterId === body.secondMonsterId) {
        return next(new AuthError(400, 'INVALID_INPUT', 'Two different monster IDs are required.'));
      }
      next();
    });
  };



  // [ POST ] ----------------------------------------
  router.post('/fusions', requireMutation(settings), requireAuthenticatedUser(database), requireFusionBody, controller.fusion);
  router.post('/:id/release', requireMutation(settings), requireAuthenticatedUser(database), controller.release);
  router.use(handleRequestError);

  return router;
}
