import { randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { CookieOptions, SessionData } from 'express-session';

export const ACCOUNT_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
export const PENDING_SESSION_MS = 15 * 60 * 1000;
export const AUTH_COOKIE_NAME = 'mgf.sid';

export type PendingIdentity = { sub: string; email: string };

declare module 'express-session' {
  interface SessionData {
    csrfToken?: string;
    expiresAt?: number;
    pendingIdentity?: PendingIdentity;
    userId?: string;
  }
}

export type AuthSessionData = SessionData & { csrfToken: string; expiresAt: number };

export type AuthSettings = {
  googleClientId: string;
  sessionSecret: string;
  appOrigin: string;
  production: boolean;
  trustProxy: string[];
};

export function readAuthSettings(env: NodeJS.ProcessEnv = process.env): AuthSettings {
  const googleClientId = env.GOOGLE_CLIENT_ID?.trim();
  const sessionSecret = env.SESSION_SECRET;
  const appOrigin = env.APP_ORIGIN;
  const production = env.NODE_ENV === 'production';

  if (!googleClientId) {
    throw new Error('GOOGLE_CLIENT_ID is required.');
  }

  if (!sessionSecret || sessionSecret.trim().length < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 non-padding characters.');
  }

  if (!appOrigin) {
    throw new Error('APP_ORIGIN is required.');
  }

  const origin = new URL(appOrigin);

  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== appOrigin) {
    throw new Error('APP_ORIGIN must be an exact HTTP(S) origin without a path or credentials.');
  }

  if (production && origin.protocol !== 'https:') {
    throw new Error('APP_ORIGIN must use HTTPS in production.');
  }

  const trustProxy: string[] = [];
  const configuredProxy = env.TRUST_PROXY_CIDRS?.trim();

  if (configuredProxy) {
    for (const entry of configuredProxy.split(',')) {
      const address = entry.trim();
      const [ip, prefix, extra] = address.split('/');
      const family = isIP(ip);
      const maximumPrefix = family === 4 ? 32 : 128;

      if (!family || extra !== undefined) {
        throw new Error('TRUST_PROXY_CIDRS accepts only explicit IP addresses or CIDR ranges.');
      }

      if (prefix !== undefined) {
        const prefixLength = Number(prefix);

        if (!/^\d+$/.test(prefix) || prefixLength < 1 || prefixLength > maximumPrefix) {
          throw new Error('TRUST_PROXY_CIDRS must not contain /0 or invalid CIDR prefixes.');
        }
      }

      trustProxy.push(address);
    }
  }

  return { googleClientId, sessionSecret, appOrigin, production, trustProxy };
}

export function authCookieOptions(settings: AuthSettings): CookieOptions {
  return { path: '/api', httpOnly: true, sameSite: 'lax', secure: settings.production };
}

export function setSessionDeadline(data: SessionData, expiresAt: number): void {
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt > 8_640_000_000_000_000) {
    throw new Error('A session deadline must be a valid future timestamp.');
  }

  data.expiresAt = expiresAt;
  data.cookie.expires = new Date(expiresAt);
  data.cookie.originalMaxAge = Math.max(0, expiresAt - Date.now());

  // express-session's default touch slides cookie expiry by time spent in the handler.
  // Keep the explicit deadline instead; methods are not included in session JSON.
  Object.assign(data, { touch: () => data });
}

export function createCsrfToken(): string {
  return randomBytes(32).toString('hex');
}

export function isValidCsrfToken(expected: string | undefined, received: string | undefined): boolean {
  if (!expected || !received || !/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(received)) {
    return false;
  }

  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'));
}

export function isAllowedOrigin(origin: string | undefined, settings: AuthSettings): boolean {
  return origin === settings.appOrigin;
}

export function isAllowedCsrfBootstrap(origin: string | undefined, fetchSite: string | undefined, settings: AuthSettings): boolean {
  if (origin !== undefined && !isAllowedOrigin(origin, settings)) {
    return false;
  }

  return fetchSite === undefined || fetchSite === 'same-origin' || fetchSite === 'none';
}

export function isAllowedAuthProtocol(secure: boolean, settings: AuthSettings): boolean {
  return !settings.production || secure;
}
