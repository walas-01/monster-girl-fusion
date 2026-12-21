import { Router, json } from 'express';
import type { RequestHandler, Router as ExpressRouter } from 'express';
import type Database from 'better-sqlite3';
import type { AuthSettings } from '../auth.ts';
import { createExpeditionController } from '../controllers/expeditions.ts';
import { AuthError } from '../services/auth.ts';
import { handleRequestError, requireAuthenticatedUser, requireMutation } from '../session-middleware.ts';

export function createExpeditionRouter(database: Database.Database, sessionMiddleware: ExpressRouter, settings: AuthSettings): Router {
  const router = Router();
  const controller = createExpeditionController(database);
  const parseJson = json({ limit: '16kb', strict: true });

  const requireExpeditionBody: RequestHandler = (req, res, next) => {
    if (!req.is('application/json')) {
      next(new AuthError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.'));
      return;
    }
    parseJson(req, res, (error) => {
      if (error) return next(error);
      const body: unknown = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).length !== 2 || !('monsterIds' in body) || !('difficulty' in body)) {
        return next(new AuthError(400, 'INVALID_INPUT', 'A team and difficulty are required.'));
      }
      next();
    });
  };

  router.use(sessionMiddleware);
  router.post('/', requireMutation(settings), requireAuthenticatedUser(database), requireExpeditionBody, controller.start);
  router.use(handleRequestError);
  return router;
}
