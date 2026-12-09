import { Router } from 'express';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import session from 'express-session';
import type Database from 'better-sqlite3';
import { AUTH_COOKIE_NAME, authCookieOptions, isAllowedAuthProtocol, isAllowedOrigin, isValidCsrfToken, setSessionDeadline } from './auth.ts';
import type { AuthSettings } from './auth.ts';
import { SQLiteSessionStore } from './session-store.ts';
import { AuthError, findAccountById } from './services/auth.ts';

export function requireMutation(settings: AuthSettings): RequestHandler {
  return (req, res, next) => {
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
}

export const handleRequestError: ErrorRequestHandler = (error: unknown, req, res, next) => {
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

export function createSessionMiddleware(database: Database.Database, settings: AuthSettings): Router {
  const router = Router();
  const store = new SQLiteSessionStore(database);

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAllowedAuthProtocol(req.secure, settings)) {
      res.status(403).json({ error: { code: 'HTTPS_REQUIRED', message: 'HTTPS is required for authentication.' } });
      return;
    }
    next();
  });

  router.use(session({
    name: AUTH_COOKIE_NAME,
    secret: settings.sessionSecret,
    store,
    cookie: authCookieOptions(settings),
    resave: false,
    saveUninitialized: false,
    rolling: false,
  }));

  router.use((req, res, next) => {
    const deadline = req.session.expiresAt;
    if (deadline !== undefined) {
      if (deadline <= Date.now()) {
        // A deadline may pass between the store read and this middleware.
        req.session.destroy(next);
        return;
      }
      setSessionDeadline(req.session, deadline);
    }
    next();
  });

  return router;
}

export function requireAuthenticatedUser(database: Database.Database): RequestHandler {
  return (req, res, next) => {
    const deadline = req.session?.expiresAt;
    const userId = req.session?.userId;
    if (deadline === undefined || deadline <= Date.now() || !userId) {
      res.status(401).json({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'An authenticated account is required.' } });
      return;
    }

    const account = findAccountById(database, userId);
    if (!account) {
      res.status(401).json({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'An authenticated account is required.' } });
      return;
    }

    res.locals.authenticatedUserId = account.id;
    next();
  };
}
