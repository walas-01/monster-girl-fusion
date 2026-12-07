import { Router } from 'express';
import type { RequestHandler } from 'express';
import session from 'express-session';
import type Database from 'better-sqlite3';
import { AUTH_COOKIE_NAME, authCookieOptions, isAllowedAuthProtocol, setSessionDeadline } from './auth.ts';
import type { AuthSettings } from './auth.ts';
import { SQLiteSessionStore } from './session-store.ts';
import { findAccountById } from './services/auth.ts';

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
