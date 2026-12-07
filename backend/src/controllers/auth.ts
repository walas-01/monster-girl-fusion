import type { Request, Response } from 'express';
import type { SessionData } from 'express-session';
import type Database from 'better-sqlite3';
import {
  ACCOUNT_SESSION_MS, PENDING_SESSION_MS, AUTH_COOKIE_NAME, authCookieOptions,
  createCsrfToken, setSessionDeadline,
} from '../auth.ts';
import type { AuthSettings, PendingIdentity } from '../auth.ts';
import {
  AuthError, createGoogleVerifier, completeRegistration, findAccountById,
  findAccountByGoogleSub, normalizeUsername,
} from '../services/auth.ts';
import type { Account } from '../services/auth.ts';

type SessionView =
  | { status: 'anonymous' }
  | { status: 'pending_username' }
  | { status: 'authenticated'; user: Account };

function isLiveSession(req: Request): boolean {
  return req.session?.expiresAt !== undefined && req.session.expiresAt > Date.now();
}

async function destroySession(req: Request): Promise<void> {
  if (!req.session) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    req.session.destroy(error => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

async function saveSession(req: Request): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    req.session.save(error => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

// Body parsing/field validation runs in the router before these handlers.
function bodyString(req: Request, field: 'credential' | 'username'): string {
  return (req.body as Record<string, string>)[field];
}

export function createAuthController(database: Database.Database, settings: AuthSettings) {
  const verifyGoogleIdentity = createGoogleVerifier(settings.googleClientId);

  function clearCookie(res: Response): void {
    const cookie = authCookieOptions(settings);
    res.clearCookie(AUTH_COOKIE_NAME, {
      path: cookie.path, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, secure: settings.production,
    });
  }

  async function replaceSession(req: Request, res: Response, identity?: PendingIdentity, account?: Account): Promise<void> {
    try {
      // Store.regenerate also works after boundary expiry removed req.session.
      await new Promise<void>((resolve, reject) => {
        req.sessionStore.regenerate(req, error => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
      req.session.csrfToken = createCsrfToken();
      if (account) {
        req.session.userId = account.id;
      } else if (identity) {
        req.session.pendingIdentity = identity;
      }
      const duration = account ? ACCOUNT_SESSION_MS : PENDING_SESSION_MS;
      setSessionDeadline(req.session, Date.now() + duration);
      await saveSession(req);
    } catch (error) {
      // Do not let response-time auto-save retry a failed identity transition.
      clearCookie(res);
      try {
        await destroySession(req);
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Session replacement and cleanup failed.');
      }
      throw error;
    }
  }

  async function readSession(req: Request, res: Response): Promise<SessionView> {
    if (!isLiveSession(req)) {
      if (req.session?.expiresAt !== undefined) {
        await destroySession(req);
        clearCookie(res);
      }
      return { status: 'anonymous' };
    }

    if (req.session.userId) {
      const account = findAccountById(database, req.session.userId);
      if (!account) {
        await destroySession(req);
        clearCookie(res);
        return { status: 'anonymous' };
      }
      return { status: 'authenticated', user: account };
    }

    if (req.session.pendingIdentity) {
      const account = findAccountByGoogleSub(database, req.session.pendingIdentity.sub);
      if (account) {
        await replaceSession(req, res, undefined, account);
        return { status: 'authenticated', user: account };
      }
      return { status: 'pending_username' };
    }
    return { status: 'anonymous' };
  }

  async function getSession(req: Request, res: Response): Promise<void> {
    res.json(await readSession(req, res));
  }

  async function getCsrf(req: Request, res: Response): Promise<void> {
    await readSession(req, res);
    if (!isLiveSession(req)) {
      await replaceSession(req, res);
    }
    res.json({ csrfToken: req.session.csrfToken });
  }

  async function signInWithGoogle(req: Request, res: Response): Promise<void> {
    const current = await readSession(req, res);
    if (current.status === 'authenticated') {
      throw new AuthError(409, 'ALREADY_AUTHENTICATED', 'Sign out before starting another Google sign-in.');
    }
    const originalDeadline = req.session?.expiresAt;
    const originalCsrf = req.session?.csrfToken;
    if (!isLiveSession(req)) {
      throw new AuthError(401, 'SESSION_EXPIRED', 'The session has expired.');
    }
    const identity = await verifyGoogleIdentity(bodyString(req, 'credential'));
    // Key retrieval is asynchronous: logout/replacement may have invalidated the original SID meanwhile.
    const stored = await new Promise<SessionData | null>((resolve, reject) => {
      req.sessionStore.get(req.sessionID, (error, data) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(data ?? null);
      });
    });
    if (
      originalDeadline === undefined || originalDeadline <= Date.now()
      || !stored || stored.expiresAt !== originalDeadline || stored.csrfToken !== originalCsrf
    ) {
      throw new AuthError(401, 'SESSION_EXPIRED', 'The session has expired.');
    }
    const account = findAccountByGoogleSub(database, identity.sub);
    await replaceSession(req, res, identity, account);
    if (account) {
      res.json({ status: 'authenticated', user: account });
    } else {
      res.json({ status: 'pending_username' });
    }
  }

  async function completeUsername(req: Request, res: Response): Promise<void> {
    const wasPending = req.session?.pendingIdentity !== undefined;
    const current = await readSession(req, res);
    const value = bodyString(req, 'username');
    if (current.status === 'authenticated') {
      if (!wasPending && normalizeUsername(value).toLowerCase() !== current.user.username.toLowerCase()) {
        throw new AuthError(409, 'USERNAME_PERMANENT', 'The account username cannot be changed.');
      }
      res.json(current);
      return;
    }
    if (current.status !== 'pending_username' || !req.session.pendingIdentity) {
      throw new AuthError(401, 'PENDING_IDENTITY_REQUIRED', 'A verified pending Google identity is required.');
    }
    // Commit account/progress first. A subsequent session failure must not roll back or reset the account.
    const account = completeRegistration(database, req.session.pendingIdentity, value);
    await replaceSession(req, res, undefined, account);
    res.json({ status: 'authenticated', user: account });
  }

  async function signOut(req: Request, res: Response): Promise<void> {
    await destroySession(req);
    clearCookie(res);
    res.sendStatus(204);
  }

  return { getSession, getCsrf, signInWithGoogle, completeUsername, signOut };
}
