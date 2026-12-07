import session from 'express-session';
import type { SessionData } from 'express-session';
import type Database from 'better-sqlite3';
import type { AuthSessionData } from './auth.ts';

type StoreCallback = (error?: unknown) => void;
type GetCallback = (error: unknown, data?: SessionData | null) => void;
type SessionRow = { expires_at: number; data: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertSessionData(value: unknown): asserts value is AuthSessionData {
  if (!isRecord(value) || !isRecord(value.cookie)) {
    throw new Error('Stored session data must include a cookie object.');
  }

  if (typeof value.csrfToken !== 'string' || !/^[a-f0-9]{64}$/.test(value.csrfToken)) {
    throw new Error('Stored session data must include a valid CSRF token.');
  }

  if (typeof value.expiresAt !== 'number' || !Number.isSafeInteger(value.expiresAt) || value.expiresAt < 1 || value.expiresAt > 8_640_000_000_000_000) {
    throw new Error('Stored session data must include a valid absolute deadline.');
  }

  if (value.userId !== undefined && (typeof value.userId !== 'string' || value.userId.length !== 36)) {
    throw new Error('Stored session data contains an invalid account reference.');
  }

  if (value.pendingIdentity !== undefined) {
    const identity = value.pendingIdentity;

    if (
      !isRecord(identity)
      || typeof identity.sub !== 'string' || identity.sub.length < 1 || identity.sub.length > 255
      || typeof identity.email !== 'string' || identity.email.length < 3 || identity.email.length > 320
    ) {
      throw new Error('Stored session data contains an invalid pending identity.');
    }

    if (value.userId !== undefined) {
      throw new Error('A session cannot contain both a pending identity and an account reference.');
    }
  }
}

export class SQLiteSessionStore extends session.Store {
  private readonly database: Database.Database;

  constructor(database: Database.Database) {
    super();
    this.database = database;
    this.database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  }

  override get(sid: string, callback: GetCallback): void {
    let data: SessionData | null = null;

    try {
      const row = this.database.prepare('SELECT expires_at, data FROM sessions WHERE sid = ?').get(sid) as SessionRow | undefined;

      if (row && row.expires_at <= Date.now()) {
        this.database.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      } else if (row) {
        const parsed: unknown = JSON.parse(row.data);

        assertSessionData(parsed);

        if (parsed.expiresAt !== row.expires_at) {
          throw new Error('Stored session deadline does not match its expiration column.');
        }

        data = parsed;
      }
    } catch (error) {
      callback(error);
      return;
    }

    // Call outside the operation's try block: a consumer exception is not a store failure.
    callback(null, data);
  }

  override set(sid: string, data: SessionData, callback?: StoreCallback): void {
    try {
      assertSessionData(data);

      if (data.expiresAt <= Date.now()) {
        throw new Error('An expired session cannot be saved.');
      }

      const serialized = JSON.stringify(data);

      this.database.transaction(() => {
        this.database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
        this.database.prepare(`INSERT INTO sessions (sid, expires_at, data) VALUES (?, ?, ?)
          ON CONFLICT(sid) DO UPDATE SET expires_at = excluded.expires_at, data = excluded.data`)
          .run(sid, data.expiresAt, serialized);
      })();
    } catch (error) {
      callback?.(error);
      return;
    }

    callback?.();
  }

  override destroy(sid: string, callback?: StoreCallback): void {
    try {
      this.database.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
    } catch (error) {
      callback?.(error);
      return;
    }

    callback?.();
  }

  override touch(sid: string, _data: SessionData, callback?: StoreCallback): void {
    try {
      // No sliding expiry or identity writes, even if middleware has refreshed its cookie.
      this.database.prepare('DELETE FROM sessions WHERE sid = ? AND expires_at <= ?').run(sid, Date.now());
    } catch (error) {
      callback?.(error);
      return;
    }

    callback?.();
  }
}
