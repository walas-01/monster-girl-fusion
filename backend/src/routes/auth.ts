import { Router, json } from 'express';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import {
  isAllowedOrigin, isAllowedCsrfBootstrap, isValidCsrfToken,
} from '../auth.ts';
import type { AuthSettings } from '../auth.ts';
import { createAuthController } from '../controllers/auth.ts';
import { AuthError } from '../services/auth.ts';
import type { Router as ExpressRouter } from 'express';

export function createAuthRouter(database: Database.Database, settings: AuthSettings, sessionMiddleware: ExpressRouter): Router {
  const router = Router();
  const controller = createAuthController(database, settings);
  router.use(sessionMiddleware);



  
  const requireMutation: RequestHandler = (req, res, next) => {
    if (!isAllowedOrigin(req.get('Origin'), settings)) {
      next(new AuthError(403, 'ORIGIN_REJECTED', 'The request origin is not allowed.'));
      return;
    }
    if (req.session?.expiresAt === undefined || req.session.expiresAt <= Date.now()) {
      next(new AuthError(401, 'SESSION_EXPIRED', 'The session has expired.'));
      return;
    }
    if (!isValidCsrfToken(req.session.csrfToken, req.get('X-CSRF-Token'))) {
      next(new AuthError(403, 'INVALID_CSRF_TOKEN', 'The CSRF token is invalid.'));
      return;
    }
    next();
  };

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
  
  router.post('/google', requireMutation, requireBody('credential'), controller.signInWithGoogle);

  router.post('/username', requireMutation, requireBody('username'), controller.completeUsername);

  router.post('/logout', requireMutation, controller.signOut);





  const handleAuthError: ErrorRequestHandler = (error: unknown, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error instanceof AuthError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    // Body-parser errors can contain raw request data; never return or log them.
    if (error instanceof Error && 'type' in error) {
      if (error.type === 'entity.too.large') {
        res.status(413).json({ error: { code: 'BODY_TOO_LARGE', message: 'The request body exceeds 16 KiB.' } });
        return;
      }
      if (error.type === 'entity.parse.failed') {
        res.status(400).json({ error: { code: 'INVALID_JSON', message: 'The request body must be a JSON object.' } });
        return;
      }
      if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
        res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'The request encoding is not supported.' } });
        return;
      }
    }
    next(error);
  };
  
  router.use(handleAuthError);

  return router;
}
