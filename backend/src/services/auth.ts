import { randomUUID } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import type Database from 'better-sqlite3';
import type { PendingIdentity } from '../auth.ts';

export type Account = { id: string; username: string };
type AccountRow = Account & { progress_user_id: string | null };

export class AuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createGoogleVerifier(clientId: string) {
  const client = new OAuth2Client({
    clientId,
    issuers: ['accounts.google.com', 'https://accounts.google.com'],
    transporterOptions: { timeout: 5000, retryConfig: { retry: 0 } },
  });

  // Distinguish certificate transport failure from rejection of an ID token.
  client.transporter.interceptors.response.add({
    rejected: () => {
      throw new AuthError(503, 'GOOGLE_UNAVAILABLE', 'Google verification is temporarily unavailable.');
    },
  });

  return async function verifyGoogleIdentity(credential: string): Promise<PendingIdentity> {
    try {
      const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
      const payload = ticket.getPayload();

      if (
        !payload
        || typeof payload.sub !== 'string' || !/^\S{1,255}$/.test(payload.sub)
        || typeof payload.email !== 'string' || payload.email.length > 320
        || !/^[^\s@]+@[^\s@]+$/.test(payload.email)
        || payload.email_verified !== true
        || !Number.isSafeInteger(payload.exp) || payload.exp <= Date.now() / 1000
      ) {
        throw new AuthError(401, 'INVALID_GOOGLE_TOKEN', 'The Google ID token is invalid or expired.');
      }

      return { sub: payload.sub, email: payload.email };
    } catch (error) {
      if (error instanceof AuthError && error.code === 'GOOGLE_UNAVAILABLE') {
        // The Google client can prepend internal text to transport error messages.
        throw new AuthError(503, 'GOOGLE_UNAVAILABLE', 'Google verification is temporarily unavailable.');
      }
      throw new AuthError(401, 'INVALID_GOOGLE_TOKEN', 'The Google ID token is invalid or expired.');
    }
  };
}

function checkedAccount(row: AccountRow | undefined): Account | undefined {
  if (!row) {
    return undefined;
  }
  if (row.progress_user_id === null) {
    throw new Error('Account progress is missing.');
  }
  return { id: row.id, username: row.username };
}




// 

export function findAccountById(database: Database.Database, id: string): Account | undefined {
  const row = database.prepare(`SELECT users.id, users.username, player_progress.user_id AS progress_user_id
    FROM users LEFT JOIN player_progress ON player_progress.user_id = users.id
    WHERE users.id = ?`).get(id) as AccountRow | undefined;
  return checkedAccount(row);
}

export function findAccountByGoogleSub(database: Database.Database, sub: string): Account | undefined {
  const row = database.prepare(`SELECT users.id, users.username, player_progress.user_id AS progress_user_id
    FROM users LEFT JOIN player_progress ON player_progress.user_id = users.id
    WHERE users.google_id = ?`).get(sub) as AccountRow | undefined;
  return checkedAccount(row);
}

export function normalizeUsername(value: string): string {
  const username = value.trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username) || !/[A-Za-z0-9]/.test(username)) {
    throw new AuthError(400, 'INVALID_USERNAME', 'Username must contain 3–20 ASCII letters, numbers or underscores, including a letter or number.');
  }
  return username;
}

export function completeRegistration(database: Database.Database, identity: PendingIdentity, value: string): Account {
  // Lock before the sub recheck so another connection cannot create the same identity between reads/writes.
  return database.transaction(() => {
    const existing = findAccountByGoogleSub(database, identity.sub);
    if (existing) {
      return existing;
    }

    const username = normalizeUsername(value);
    const id = randomUUID();
    try {
      database.prepare(`INSERT INTO users
        (id, google_id, email, username, crystals, mushrooms, souls, created_at)
        VALUES (?, ?, ?, ?, 0, 0, 0, ?)`).run(id, identity.sub, identity.email, username, Date.now());
    } catch (error) {
      if (
        error instanceof Error && 'code' in error && error.code === 'SQLITE_CONSTRAINT_UNIQUE'
        && database.prepare('SELECT id FROM users WHERE username = ?').get(username)
      ) {
        throw new AuthError(409, 'USERNAME_TAKEN', 'That username is already taken.');
      }
      throw error;
    }

    database.prepare(`INSERT INTO player_progress
      (user_id, monster_capacity_level, egg_capacity_level, incubation_speed_level,
       highest_expedition_difficulty, starters_granted_at, max_party_size)
      VALUES (?, 0, 0, 0, 4, NULL, 3)`).run(id);
    return { id, username };
  }).immediate();
}
