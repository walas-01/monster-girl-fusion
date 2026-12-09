import { Router, json } from 'express';
import type { RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import {
  isAllowedCsrfBootstrap,
} from '../auth.ts';
import type { AuthSettings } from '../auth.ts';
import { createAuthController } from '../controllers/auth.ts';
import { AuthError } from '../services/auth.ts';
import type { Router as ExpressRouter } from 'express';
import { handleRequestError, requireMutation } from '../session-middleware.ts';

export function createAuthRouter(database: Database.Database, settings: AuthSettings, sessionMiddleware: ExpressRouter): Router {
  const router = Router();
  const controller = createAuthController(database, settings);
  router.use(sessionMiddleware);



  
  const requireAuthMutation = requireMutation(settings);

  const parseJson = json({ limit: '16kb', strict: true });




  function requireBody(field: 'credential' | 'username'): RequestHandler {
    return (req, res, next) => {
      if (!req.is('application/json')) {
        next(new AuthError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.'));
        return;
      }
      parseJson(req, res, error => {
        if (error) {
          next(error);
          return;
        }
        const body: unknown = req.body;
        if (
          typeof body !== 'object' || body === null || Array.isArray(body)
          || Object.keys(body).length !== 1 || !Object.hasOwn(body, field)
          || typeof (body as Record<string, unknown>)[field] !== 'string'
          || (body as Record<string, string>)[field].trim().length === 0
        ) {
          next(new AuthError(400, 'INVALID_INPUT', `A single nonempty ${field} string is required.`));
          return;
        }
        next();
      });
    };
  }







  router.get('/session', controller.getSession);


  router.get('/csrf', (req, res, next) => {
    if (!isAllowedCsrfBootstrap(req.get('Origin'), req.get('Sec-Fetch-Site'), settings)) {
      next(new AuthError(403, 'ORIGIN_REJECTED', 'The request origin is not allowed.'));
      return;
    }
    next();
  }, controller.getCsrf);
  
  router.post('/google', requireAuthMutation, requireBody('credential'), controller.signInWithGoogle);

  router.post('/username', requireAuthMutation, requireBody('username'), controller.completeUsername);

  router.post('/logout', requireAuthMutation, controller.signOut);





  router.use(handleRequestError);

  return router;
}
