import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { OAuth2Client } from 'google-auth-library';
import { createApp } from '../src/app.ts';
import { readAuthSettings } from '../src/auth.ts';
import { openDatabase } from '../src/database/database.ts';
import { runMigrations } from '../src/database/migrations.ts';
import { createAuthRouter } from '../src/routes/auth.ts';
import { createSessionMiddleware } from '../src/session-middleware.ts';
import { registerShutdown } from '../src/server.ts';
import { SQLiteSessionStore } from '../src/session-store.ts';
import { AuthError, normalizeUsername } from '../src/services/auth.ts';

const settings = readAuthSettings({
  GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
  SESSION_SECRET: 's'.repeat(64),
  APP_ORIGIN: 'http://localhost:5173',
});
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

function credential(sub = 'probe-sub', emailVerified = true, claims: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'probe' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://accounts.google.com', aud: settings.googleClientId,
    iat: now - 60, exp: now + 3600, sub, email: 'probe@example.invalid', email_verified: emailVerified, ...claims,
  })).toString('base64url');
  const content = header + '.' + payload;
  return content + '.' + sign('RSA-SHA256', Buffer.from(content), privateKey).toString('base64url');
}

async function fixture(context: TestContext, configureTransport?: (client: OAuth2Client) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'monster-auth-endpoints-'));
  const path = join(directory, 'test.sqlite');
  let database = openDatabase(path, 'test');
  let server = createServer();
  let shutdown = registerShutdown(server, 3000, () => database.close());
  context.after(async () => {
    try {
      await shutdown();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  runMigrations(database);
  // Only Google's certificate source is substituted. The library still verifies real RSA signatures/claims.
  const originalCertificates = OAuth2Client.prototype.getFederatedSignonCertsAsync;
  const certificates = context.mock.method(OAuth2Client.prototype, 'getFederatedSignonCertsAsync', async function (this: OAuth2Client) {
    assert.equal(this.transporter.defaults.timeout, 5000);
    assert.equal(this.transporter.defaults.retryConfig?.retry, 0);
    if (configureTransport) {
      configureTransport(this);
      return originalCertificates.call(this);
    }
    return { certs: { probe: publicKey.export({ type: 'spki', format: 'pem' }).toString() } };
  });
  let baseUrl = '';
  async function listen(): Promise<void> {
    server.on('request', createApp(createAuthRouter(database, settings, createSessionMiddleware(database, settings))));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    baseUrl = `http://127.0.0.1:${address.port}/api/auth`;
  }
  await listen();

  async function restart(): Promise<void> {
    await shutdown();
    database = openDatabase(path, 'test');
    server = createServer();
    shutdown = registerShutdown(server, 3000, () => database.close());
    runMigrations(database);
    await listen();
  }
  let cookie = '';
  let csrfToken = '';

  async function request(path: string, method = 'GET', body?: unknown, extraHeaders: Record<string, string> = {}): Promise<Response> {
    const headers: Record<string, string> = { Cookie: cookie, Connection: 'close', ...extraHeaders };
    if (method === 'POST') {
      headers.Origin = settings.appOrigin;
      headers['X-CSRF-Token'] = csrfToken;
      headers['Content-Type'] = 'application/json';
      Object.assign(headers, extraHeaders);
    }
    let requestBody: string | undefined;
    if (typeof body === 'string') {
      requestBody = body;
    } else if (body !== undefined) {
      requestBody = JSON.stringify(body);
    }
    const response = await fetch(baseUrl + path, {
      method, headers, body: requestBody,
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const issued = response.headers.get('set-cookie');
    if (issued) {
      cookie = issued.split(';')[0];
    }
    return response;
  }

  async function bootstrap(): Promise<void> {
    const response = await request('/csrf');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(typeof body === 'object' && body !== null && 'csrfToken' in body);
    assert.equal(typeof body.csrfToken, 'string');
    csrfToken = body.csrfToken as string;
  }

  async function signIn(sub = 'probe-sub'): Promise<void> {
    await bootstrap();
    const response = await request('/google', 'POST', { credential: credential(sub) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'pending_username' });
    await bootstrap();
  }

  return {
    get database() { return database; }, get baseUrl() { return baseUrl; },
    request, bootstrap, signIn, certificates, restart,
    stop: () => shutdown(), path,
    currentCookie: () => cookie, currentCsrf: () => csrfToken,
  };
}

test('real session inspection does not allocate; CSRF bootstrap persists once without rolling its deadline', async (context) => {
  const { database, request, bootstrap, currentCsrf } = await fixture(context);
  const inspected = await request('/session');
  assert.deepEqual(await inspected.json(), { status: 'anonymous' });
  assert.equal(inspected.headers.get('set-cookie'), null);
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
  await bootstrap();
  const token = currentCsrf();
  const before = database.prepare('SELECT * FROM sessions').get();
  await bootstrap();
  assert.equal(currentCsrf(), token);
  assert.deepEqual(database.prepare('SELECT * FROM sessions').get(), before);
});

test('verified Google identity waits for username, then creates exact initial account/progress, renews SID/CSRF and logs out', async (context) => {
  const { database, request, bootstrap, currentCookie, currentCsrf } = await fixture(context);
  await bootstrap();
  const anonymousCookie = currentCookie();
  const anonymousCsrf = currentCsrf();
  const pending = await request('/google', 'POST', { credential: credential() });
  assert.equal(pending.status, 200);
  assert.deepEqual(await pending.json(), { status: 'pending_username' });
  assert.notEqual(currentCookie(), anonymousCookie);
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
  assert.equal(database.prepare('SELECT count(*) FROM player_progress').pluck().get(), 0);
  await bootstrap();
  assert.notEqual(currentCsrf(), anonymousCsrf);
  const pendingCookie = currentCookie();
  const created = await request('/username', 'POST', { username: '  Test_Player  ' });
  assert.equal(created.status, 200);
  const account = database.prepare('SELECT * FROM users').get() as Record<string, unknown>;
  assert.deepEqual(await created.json(), { status: 'authenticated', user: { id: account.id, username: 'Test_Player' } });
  assert.deepEqual(account, {
    id: account.id, google_id: 'probe-sub', email: 'probe@example.invalid', username: 'Test_Player',
    crystals: 0, mushrooms: 0, souls: 0, created_at: account.created_at,
  });
  assert.equal(typeof account.created_at, 'number');
  assert.deepEqual(database.prepare('SELECT * FROM player_progress').get(), {
    user_id: account.id, monster_capacity_level: 0, egg_capacity_level: 0, incubation_speed_level: 0,
    highest_expedition_difficulty: 4, starters_granted_at: null, max_party_size: 3,
  });
  assert.equal(database.prepare('SELECT count(*) FROM monsters').pluck().get(), 0);
  assert.equal(database.prepare('SELECT count(*) FROM eggs').pluck().get(), 0);
  assert.notEqual(currentCookie(), pendingCookie);
  await bootstrap();
  const loggedOut = await request('/logout', 'POST');
  assert.equal(loggedOut.status, 204);
  assert.match(loggedOut.headers.get('set-cookie') ?? '', /mgf\.sid=; Path=\/api; Expires=Thu, 01 Jan 1970/);
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
  assert.deepEqual(await (await request('/session')).json(), { status: 'anonymous' });
});

test('returning Google identity recovers its permanent username and balances without account switching', async (context) => {
  const { database, request, signIn, bootstrap } = await fixture(context);
  await signIn();
  assert.equal((await request('/username', 'POST', { username: 'Original_Name' })).status, 200);
  database.prepare('UPDATE users SET crystals = 17').run();
  await bootstrap();
  assert.equal((await request('/logout', 'POST')).status, 204);
  await bootstrap();
  const returning = await request('/google', 'POST', { credential: credential() });
  assert.equal(returning.status, 200);
  const account = database.prepare('SELECT id, username FROM users').get();
  assert.deepEqual(await returning.json(), { status: 'authenticated', user: account });
  assert.equal(database.prepare('SELECT crystals FROM users').pluck().get(), 17);
  await bootstrap();
  const switchAccount = await request('/google', 'POST', { credential: credential('another-sub') });
  assert.equal(switchAccount.status, 409);
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 1);
});

test('username errors retain pending identity and permanent-name resubmission never renames an account', async (context) => {
  const { database, request, signIn, bootstrap } = await fixture(context);
  await signIn();
  assert.equal((await request('/username', 'POST', { username: '___' })).status, 400);
  assert.deepEqual(await (await request('/session')).json(), { status: 'pending_username' });
  assert.equal((await request('/username', 'POST', { username: 'Chosen_Name' })).status, 200);
  await bootstrap();
  assert.equal((await request('/username', 'POST', { username: 'chosen_name' })).status, 200);
  assert.equal((await request('/username', 'POST', { username: 'Other_Name' })).status, 409);
  assert.equal(database.prepare('SELECT username FROM users').pluck().get(), 'Chosen_Name');
});

test('Origin/CSRF/body guards reject before Google verification and unverified email never creates a user', async (context) => {
  const { database, request, bootstrap, certificates } = await fixture(context);
  await bootstrap();
  assert.equal((await request('/google', 'POST', { credential: credential() }, { Origin: 'https://attacker.invalid' })).status, 403);
  assert.equal((await request('/google', 'POST', { credential: credential() }, { 'X-CSRF-Token': 'bad' })).status, 403);
  assert.equal((await request('/google', 'POST', { credential: credential(), sub: 'injected' })).status, 400);
  assert.equal((await request('/google', 'POST', { credential: credential() }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal(certificates.mock.callCount(), 0);
  const rejected = await request('/google', 'POST', { credential: credential('probe-sub', false) });
  assert.equal(rejected.status, 401);
  assert.deepEqual(await rejected.json(), { error: { code: 'INVALID_GOOGLE_TOKEN', message: 'The Google ID token is invalid or expired.' } });
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
});

test('progress insertion failure rolls back account creation and keeps the pending identity', async (context) => {
  const { database, request, signIn } = await fixture(context);
  await signIn();
  database.exec("CREATE TRIGGER fail_progress BEFORE INSERT ON player_progress BEGIN SELECT RAISE(ABORT, 'private failure'); END");
  context.mock.method(console, 'error', () => {});
  const failed = await request('/username', 'POST', { username: 'Valid_Name' });
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
  assert.equal(database.prepare('SELECT count(*) FROM player_progress').pluck().get(), 0);
  assert.deepEqual(await (await request('/session')).json(), { status: 'pending_username' });
});

test('another pending context recovers the already-created account instead of renaming it', async (context) => {
  const { database, request, signIn, currentCookie, currentCsrf } = await fixture(context);
  await signIn();
  const pendingCookie = currentCookie();
  const pendingCsrf = currentCsrf();
  await request('/csrf', 'GET', undefined, { Cookie: '' });
  await signIn();
  assert.equal((await request('/username', 'POST', { username: 'First_Choice' })).status, 200);
  const recovered = await request('/username', 'POST', { username: 'Different_Choice' }, {
    Cookie: pendingCookie, 'X-CSRF-Token': pendingCsrf,
  });
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), {
    status: 'authenticated', user: database.prepare('SELECT id, username FROM users').get(),
  });
  assert.equal(database.prepare('SELECT username FROM users').pluck().get(), 'First_Choice');
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 1);
  assert.equal(database.prepare('SELECT count(*) FROM player_progress').pluck().get(), 1);
});

test('failed account-session save reports failure without retrying or rolling back a committed account; reverified login recovers it', async (context) => {
  const { database, request, signIn, bootstrap } = await fixture(context);
  await signIn();
  context.mock.method(console, 'error', () => {});
  const originalSet = SQLiteSessionStore.prototype.set;
  let failedSaves = 0;
  const save = context.mock.method(SQLiteSessionStore.prototype, 'set', function (
    this: SQLiteSessionStore,
    sid: string,
    data: Parameters<typeof originalSet>[1],
    callback: Parameters<typeof originalSet>[2],
  ) {
    if (data.userId) {
      failedSaves += 1;
      callback?.(new Error('Private injected session-save failure'));
      return;
    }
    originalSet.call(this, sid, data, callback);
  });
  const failed = await request('/username', 'POST', { username: 'Committed_Name' });
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  assert.equal(failedSaves, 1);
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 1);
  assert.equal(database.prepare('SELECT count(*) FROM player_progress').pluck().get(), 1);
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
  save.mock.restore();
  database.prepare('UPDATE users SET crystals = 23').run();
  await bootstrap();
  const recovered = await request('/google', 'POST', { credential: credential() });
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), {
    status: 'authenticated', user: database.prepare('SELECT id, username FROM users').get(),
  });
  assert.equal(database.prepare('SELECT crystals FROM users').pluck().get(), 23);
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 1);
});

const invalidClaims: Record<string, Record<string, unknown>> = {
  audience: { aud: 'other-client' },
  issuer: { iss: 'https://attacker.invalid' },
  'library extra issuer': { iss: 'googleapis.com' },
  'recently expired token within library clock skew': { exp: Math.floor(Date.now() / 1000) - 10 },
  'future issue time': { iat: Math.floor(Date.now() / 1000) + 1000 },
  'missing expiry': { exp: undefined },
  'string expiry': { exp: String(Math.floor(Date.now() / 1000) + 3600) },
  'missing sub': { sub: undefined },
  'empty sub': { sub: '' },
  'whitespace sub': { sub: '  ' },
  'newline sub': { sub: 'probe-sub\n' },
  'numeric sub': { sub: 123 },
  'long sub': { sub: 'x'.repeat(256) },
  'missing email': { email: undefined },
  'invalid email': { email: 'not-an-email' },
  'newline email': { email: 'probe@example.invalid\n' },
  'long email': { email: 'x'.repeat(320) + '@example.invalid' },
  'missing verification': { email_verified: undefined },
  'string verification': { email_verified: 'true' },
};

for (const [name, claims] of Object.entries(invalidClaims)) {
  test(`Google rejects ${name} without changing sessions, accounts or logs`, async (context) => {
    const { database, request, bootstrap } = await fixture(context);
    await bootstrap();
    const before = database.prepare('SELECT * FROM sessions').all();
    const errors = context.mock.method(console, 'error', () => {});
    const response = await request('/google', 'POST', { credential: credential('probe-sub', true, claims) });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: { code: 'INVALID_GOOGLE_TOKEN', message: 'The Google ID token is invalid or expired.' },
    });
    assert.deepEqual(database.prepare('SELECT * FROM sessions').all(), before);
    assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
    assert.equal(errors.mock.callCount(), 0);
  });
}

test('invalid RSA signature and malformed JWT never authenticate', async (context) => {
  const { database, request, bootstrap } = await fixture(context);
  await bootstrap();
  for (const token of [credential().slice(0, -8) + 'AAAAAAAA', 'not.a.jwt', 'private-token-marker']) {
    const response = await request('/google', 'POST', { credential: token });
    assert.equal(response.status, 401);
    assert.equal((await response.text()).includes(token), false);
  }
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
});

test('both documented Google issuers are accepted by real signature verification', async (context) => {
  const { request, bootstrap } = await fixture(context);
  for (const issuer of ['accounts.google.com', 'https://accounts.google.com']) {
    await bootstrap();
    const response = await request('/google', 'POST', { credential: credential('probe-sub', true, { iss: issuer }) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'pending_username' });
  }
});

test('actual Google client certificate transport reuses cached keys across verifications', async (context) => {
  let fetches = 0;
  const { request, bootstrap } = await fixture(context, client => {
    client.transporter.defaults.fetchImplementation = async () => {
      fetches += 1;
      return new Response(JSON.stringify({ probe: publicKey.export({ type: 'spki', format: 'pem' }).toString() }), {
        status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
      });
    };
  });
  for (let round = 0; round < 2; round += 1) {
    await bootstrap();
    const response = await request('/google', 'POST', { credential: credential() });
    assert.equal(response.status, 200);
    await response.json();
  }
  assert.equal(fetches, 1);
});

test('certificate HTTP failure returns safe 503 with no retry or identity changes', async (context) => {
  let fetches = 0;
  const { database, request, bootstrap } = await fixture(context, client => {
    client.transporter.defaults.fetchImplementation = async () => {
      fetches += 1;
      return new Response('private-certificate-server-error', { status: 503 });
    };
  });
  await bootstrap();
  const before = database.prepare('SELECT * FROM sessions').all();
  const errors = context.mock.method(console, 'error', () => {});
  const response = await request('/google', 'POST', { credential: credential() });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: { code: 'GOOGLE_UNAVAILABLE', message: 'Google verification is temporarily unavailable.' },
  });
  assert.equal(fetches, 1);
  assert.deepEqual(database.prepare('SELECT * FROM sessions').all(), before);
  assert.equal(errors.mock.callCount(), 0);
});

test('certificate timeout really aborts the transport after five seconds, without retries', { timeout: 12000 }, async (context) => {
  let fetches = 0;
  let aborted = false;
  const { database, request, bootstrap } = await fixture(context, client => {
    client.transporter.defaults.fetchImplementation = async (url, options) => {
      fetches += 1;
      const signal = options?.signal;
      assert.ok(signal);
      return new Promise<Response>((resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          reject(signal.reason);
        }, { once: true });
      });
    };
  });
  await bootstrap();
  const started = performance.now();
  const response = await request('/google', 'POST', { credential: credential() });
  assert.equal(response.status, 503);
  await response.json();
  assert.equal(aborted, true);
  assert.equal(fetches, 1);
  assert.ok(performance.now() - started >= 4500);
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
});

for (const path of ['/google', '/username', '/logout']) {
  test(`${path} rejects wrong/missing Origin and wrong/missing CSRF before mutations`, async (context) => {
    const { database, request, bootstrap, certificates, baseUrl, currentCookie, currentCsrf } = await fixture(context);
    await bootstrap();
    const before = database.prepare('SELECT * FROM sessions').all();
    const body = path === '/google' ? { credential: credential() } : { username: 'Valid_Name' };
    const invalidHeaders: Record<string, string>[] = [
      { Origin: 'http://localhost:5174' }, { 'X-CSRF-Token': '' }, { 'X-CSRF-Token': 'a'.repeat(64) },
    ];
    for (const headers of invalidHeaders) {
      const response = await request(path, 'POST', body, headers);
      assert.equal(response.status, 403);
      await response.json();
    }
    const missingOrigin = await fetch(baseUrl + path, {
      method: 'POST', headers: { Cookie: currentCookie(), 'X-CSRF-Token': currentCsrf(), Connection: 'close' },
    });
    assert.equal(missingOrigin.status, 403);
    await missingOrigin.json();
    const missingCsrf = await fetch(baseUrl + path, {
      method: 'POST', headers: { Cookie: currentCookie(), Origin: settings.appOrigin, Connection: 'close' },
    });
    assert.equal(missingCsrf.status, 403);
    await missingCsrf.json();
    assert.equal(certificates.mock.callCount(), 0);
    assert.deepEqual(database.prepare('SELECT * FROM sessions').all(), before);
    assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
  });
}

test('CSRF bootstrap rejects cross-origin/site metadata without allocating state', async (context) => {
  const { database, request } = await fixture(context);
  const invalidHeaders: Record<string, string>[] = [
    { Origin: 'https://attacker.invalid' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' },
  ];
  for (const headers of invalidHeaders) {
    const response = await request('/csrf', 'GET', undefined, headers);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('set-cookie'), null);
    await response.json();
  }
  assert.equal(database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
});

const invalidBodies = [
  { body: '{private-malformed-marker', status: 400 },
  { body: 'null', status: 400 },
  { body: '[]', status: 400 },
  { body: '"scalar"', status: 400 },
  { body: '{}', status: 400 },
  { body: '{"credential":42}', status: 400 },
  { body: '{"credential":" "}', status: 400 },
  { body: '{"credential":"probe","userId":"injected"}', status: 400 },
  { body: JSON.stringify({ credential: 'é'.repeat(9000) }), status: 413 },
];

test('JSON parser rejects malformed/scalar/extra/oversized bodies safely before verification', async (context) => {
  const { database, request, bootstrap, certificates } = await fixture(context);
  await bootstrap();
  const errors = context.mock.method(console, 'error', () => {});
  for (const entry of invalidBodies) {
    const response = await request('/google', 'POST', entry.body);
    assert.equal(response.status, entry.status);
    const text = await response.text();
    assert.equal(text.includes('private-malformed-marker'), false);
    assert.equal(text.includes('stack'), false);
  }
  assert.equal(certificates.mock.callCount(), 0);
  assert.equal(errors.mock.callCount(), 0);
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
});

test('JSON size boundary counts bytes and unsupported charset is a safe 415', async (context) => {
  const { request, bootstrap, certificates } = await fixture(context);
  await bootstrap();
  const overhead = Buffer.byteLength(JSON.stringify({ credential: '' }));
  const allowed = JSON.stringify({ credential: 'x'.repeat(16384 - overhead) });
  assert.equal(Buffer.byteLength(allowed), 16384);
  const atLimit = await request('/google', 'POST', allowed);
  assert.equal(atLimit.status, 401);
  await atLimit.json();
  assert.equal(certificates.mock.callCount(), 1);
  const overLimit = await request('/google', 'POST', allowed + ' ');
  assert.equal(overLimit.status, 413);
  await overLimit.json();
  assert.equal(certificates.mock.callCount(), 1);
  const charset = await request('/google', 'POST', { credential: 'probe' }, { 'Content-Type': 'application/json; charset=iso-8859-1' });
  assert.equal(charset.status, 415);
  await charset.json();
});

for (const username of ['ab', 'x'.repeat(21), '___', 'two words', 'hyphen-name', 'ábc', "x';DROP TABLE users;"]) {
  test(`username format rejects ${JSON.stringify(username)}`, () => {
    assert.throws(() => normalizeUsername(username), (error: unknown) => {
      assert.ok(error instanceof AuthError);
      assert.equal(error.code, 'INVALID_USERNAME');
      return true;
    });
  });
}

test('username accepts numeric-only, trim and both length boundaries', () => {
  for (const value of ['123', '  A_1  ', 'A'.repeat(20)]) {
    assert.equal(normalizeUsername(value), value.trim());
  }
});

test('NOCASE collision leaves the verified pending identity usable for another username', async (context) => {
  const { database, request, signIn, bootstrap } = await fixture(context);
  await signIn('first-sub');
  assert.equal((await request('/username', 'POST', { username: 'Chosen_Name' })).status, 200);
  await bootstrap();
  assert.equal((await request('/logout', 'POST')).status, 204);
  await signIn('second-sub');
  const taken = await request('/username', 'POST', { username: 'chosen_name' });
  assert.equal(taken.status, 409);
  assert.deepEqual(await taken.json(), { error: { code: 'USERNAME_TAKEN', message: 'That username is already taken.' } });
  assert.deepEqual(await (await request('/session')).json(), { status: 'pending_username' });
  assert.equal((await request('/username', 'POST', { username: 'Another_Name' })).status, 200);
  assert.equal(database.prepare('SELECT count(*) FROM users').pluck().get(), 2);
});

test('concurrent same-sub confirmations recover one account/progress without overwriting the winner', async (context) => {
  const f = await fixture(context);
  await f.signIn();
  const firstCookie = f.currentCookie();
  const firstCsrf = f.currentCsrf();
  await f.request('/csrf', 'GET', undefined, { Cookie: '' });
  await f.signIn();
  const secondCookie = f.currentCookie();
  const secondCsrf = f.currentCsrf();
  const responses = await Promise.all([
    f.request('/username', 'POST', { username: 'First_Name' }, { Cookie: firstCookie, 'X-CSRF-Token': firstCsrf }),
    f.request('/username', 'POST', { username: 'Second_Name' }, { Cookie: secondCookie, 'X-CSRF-Token': secondCsrf }),
  ]);
  for (const response of responses) assert.equal(response.status, 200);
  assert.deepEqual(await responses[0].json(), await responses[1].json());
  assert.equal(f.database.prepare('SELECT count(*) FROM users').pluck().get(), 1);
  assert.equal(f.database.prepare('SELECT count(*) FROM player_progress').pluck().get(), 1);
});

for (const state of ['pending', 'account']) {
  test(`${state} endpoints recover the same saved session after HTTP/SQLite restart without renewing expiry`, async (context) => {
    const f = await fixture(context);
    await f.signIn();
    if (state === 'account') {
      assert.equal((await f.request('/username', 'POST', { username: 'Saved_Name' })).status, 200);
      f.database.prepare('UPDATE users SET souls = 19').run();
      await f.bootstrap();
    }
    const cookie = f.currentCookie();
    const csrf = f.currentCsrf();
    const before = f.database.prepare('SELECT * FROM sessions').all();
    const view = await (await f.request('/session')).json();
    await f.restart();
    const restored = await f.request('/session');
    assert.equal(restored.status, 200);
    assert.deepEqual(await restored.json(), view);
    assert.equal(restored.headers.get('set-cookie'), null);
    await f.bootstrap();
    assert.equal(f.currentCookie(), cookie);
    assert.equal(f.currentCsrf(), csrf);
    assert.deepEqual(f.database.prepare('SELECT * FROM sessions').all(), before);
    if (state === 'account') assert.equal(f.database.prepare('SELECT souls FROM users').pluck().get(), 19);
  });
}

for (const state of ['anonymous', 'pending', 'account']) {
  test(`${state} endpoint context expires without authorizing or silently renewing`, async (context) => {
    let now = Date.now();
    context.mock.method(Date, 'now', () => now);
    const f = await fixture(context);
    await f.bootstrap();
    if (state !== 'anonymous') await f.signIn();
    if (state === 'account') {
      assert.equal((await f.request('/username', 'POST', { username: 'Expired_Name' })).status, 200);
      await f.bootstrap();
    }
    now = f.database.prepare('SELECT expires_at FROM sessions').pluck().get() as number;
    const inspected = await f.request('/session');
    assert.deepEqual(await inspected.json(), { status: 'anonymous' });
    assert.equal(inspected.headers.get('set-cookie'), null);
    const expiredMutation = await f.request('/username', 'POST', { username: 'Cannot_Create' });
    assert.equal(expiredMutation.status, 401);
    await expiredMutation.json();
    assert.equal(f.database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
    await f.bootstrap();
    assert.equal(f.database.prepare('SELECT count(*) FROM sessions').pluck().get(), 1);
  });
}

test('rotated and logged-out cookies/CSRF tokens cannot be replayed', async (context) => {
  const f = await fixture(context);
  await f.bootstrap();
  const anonymousCookie = f.currentCookie();
  const anonymousCsrf = f.currentCsrf();
  await f.signIn();
  const staleToken = await f.request('/username', 'POST', { username: 'No_Create' }, { 'X-CSRF-Token': anonymousCsrf });
  assert.equal(staleToken.status, 403);
  await staleToken.json();
  const staleCookie = await f.request('/session', 'GET', undefined, { Cookie: anonymousCookie });
  assert.deepEqual(await staleCookie.json(), { status: 'anonymous' });
  const pendingCookie = f.currentCookie();
  const pendingCsrf = f.currentCsrf();
  const logout = await f.request('/logout', 'POST');
  assert.equal(logout.status, 204);
  const replay = await f.request('/username', 'POST', { username: 'No_Create' }, { Cookie: pendingCookie, 'X-CSRF-Token': pendingCsrf });
  assert.equal(replay.status, 401);
  await replay.json();
  assert.equal(f.database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
});

test('deleted accounts are anonymous, while missing progress fails safely without repair', async (context) => {
  const f = await fixture(context);
  await f.signIn();
  assert.equal((await f.request('/username', 'POST', { username: 'Deleted_Name' })).status, 200);
  f.database.prepare('DELETE FROM player_progress').run();
  const errors = context.mock.method(console, 'error', () => {});
  const inconsistent = await f.request('/session');
  assert.equal(inconsistent.status, 500);
  assert.deepEqual(await inconsistent.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  assert.equal(f.database.prepare('SELECT count(*) FROM player_progress').pluck().get(), 0);
  assert.deepEqual(errors.mock.calls.map(call => call.arguments), [['Unhandled request error.']]);
  f.database.prepare('DELETE FROM users').run();
  const deleted = await f.request('/session');
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { status: 'anonymous' });
  assert.match(deleted.headers.get('set-cookie') ?? '', /mgf\.sid=;/);
  assert.equal(f.database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
});

test('failed logout is not reported as success; unchanged session remains usable until a successful retry', async (context) => {
  const f = await fixture(context);
  await f.signIn();
  await f.request('/username', 'POST', { username: 'Logout_Name' });
  await f.bootstrap();
  const originalPrepare = f.database.prepare;
  const prepare = context.mock.method(f.database, 'prepare', function (sql: string) {
    if (sql === 'DELETE FROM sessions WHERE sid = ?') throw new Error('Private logout failure');
    return originalPrepare.call(f.database, sql);
  });
  context.mock.method(console, 'error', () => {});
  const failed = await f.request('/logout', 'POST');
  assert.equal(failed.status, 500);
  assert.equal(failed.headers.get('set-cookie'), null);
  await failed.json();
  prepare.mock.restore();
  const view = await f.request('/session');
  assert.equal(view.status, 200);
  assert.deepEqual(await view.json(), { status: 'authenticated', user: f.database.prepare('SELECT id, username FROM users').get() });
  assert.equal((await f.request('/logout', 'POST')).status, 204);
  assert.equal(f.database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
});

test('minimal responses/persisted state/logs exclude raw provider tokens and private errors; health remains independent', async (context) => {
  const f = await fixture(context);
  const errors = context.mock.method(console, 'error', () => {});
  const logs = context.mock.method(console, 'log', () => {});
  await f.bootstrap();
  const token = credential();
  const pending = await f.request('/google', 'POST', { credential: token });
  assert.deepEqual(await pending.json(), { status: 'pending_username' });
  assert.equal(JSON.stringify(f.database.prepare('SELECT data FROM sessions').all()).includes(token), false);
  await f.bootstrap();
  f.database.exec("CREATE TRIGGER private_failure BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, 'private-email-probe@example.invalid'); END");
  const failed = await f.request('/username', 'POST', { username: 'Private_Name' });
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } });
  assert.deepEqual(errors.mock.calls.map(call => call.arguments), [['Unhandled request error.']]);
  assert.equal(logs.mock.callCount(), 0);
  const health = await fetch(f.baseUrl.replace('/auth', '/health'), { headers: { Cookie: f.currentCookie(), Connection: 'close' } });
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('set-cookie'), null);
  assert.deepEqual(await health.json(), { status: 'ok' });
  const missing = await f.request('/not-found');
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: { code: 'NOT_FOUND', message: 'Route not found.' } });
});

for (const invalidation of ['logout', 'expiry']) {
  test(`Google response cannot promote a context invalidated by ${invalidation} while waiting`, { timeout: 5000 }, async (context) => {
    let now = Date.now();
    context.mock.method(Date, 'now', () => now);
    const f = await fixture(context);
    await f.bootstrap();
    let release: (() => void) | undefined;
    let markEntered: (() => void) | undefined;
    const held = new Promise<void>(resolve => { release = resolve; });
    const entered = new Promise<void>(resolve => { markEntered = resolve; });
    context.mock.method(OAuth2Client.prototype, 'getFederatedSignonCertsAsync', async () => {
      assert.ok(markEntered);
      markEntered();
      await held;
      return { certs: { probe: publicKey.export({ type: 'spki', format: 'pem' }).toString() } };
    });
    const pending = f.request('/google', 'POST', { credential: credential() });
    try {
      await entered;
      if (invalidation === 'logout') {
        assert.equal((await f.request('/logout', 'POST')).status, 204);
      } else {
        now = f.database.prepare('SELECT expires_at FROM sessions').pluck().get() as number;
      }
    } finally {
      release?.();
    }
    const denied = await pending;
    assert.equal(denied.status, 401);
    assert.deepEqual(await denied.json(), { error: { code: 'SESSION_EXPIRED', message: 'The session has expired.' } });
    assert.equal(f.database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
    assert.equal(f.database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
  });
}

test('pending-session save failure does not emit or persist a verified identity and can be retried explicitly', async (context) => {
  const f = await fixture(context);
  await f.bootstrap();
  const originalSet = SQLiteSessionStore.prototype.set;
  let failures = 0;
  const save = context.mock.method(SQLiteSessionStore.prototype, 'set', function (
    this: SQLiteSessionStore, sid: string, data: Parameters<typeof originalSet>[1], callback: Parameters<typeof originalSet>[2],
  ) {
    if (data.pendingIdentity) {
      failures += 1;
      callback?.(new Error('Private pending-save failure'));
      return;
    }
    originalSet.call(this, sid, data, callback);
  });
  const errors = context.mock.method(console, 'error', () => {});
  const response = await f.request('/google', 'POST', { credential: credential() });
  assert.equal(response.status, 500);
  await response.json();
  assert.equal(failures, 1);
  assert.match(response.headers.get('set-cookie') ?? '', /mgf\.sid=;/);
  assert.equal(f.database.prepare('SELECT count(*) FROM sessions').pluck().get(), 0);
  assert.equal(f.database.prepare('SELECT count(*) FROM users').pluck().get(), 0);
  assert.deepEqual(errors.mock.calls.map(call => call.arguments), [['Unhandled request error.']]);
  save.mock.restore();
  await f.signIn();
  assert.deepEqual(await (await f.request('/session')).json(), { status: 'pending_username' });
});

test('session inspection promotes an identity completed elsewhere once, then reads without renewal', async (context) => {
  const f = await fixture(context);
  await f.signIn();
  const pendingCookie = f.currentCookie();
  await f.request('/csrf', 'GET', undefined, { Cookie: '' });
  await f.signIn();
  await f.request('/username', 'POST', { username: 'Promoted_Name' });
  const promoted = await f.request('/session', 'GET', undefined, { Cookie: pendingCookie });
  assert.equal(promoted.status, 200);
  assert.deepEqual(await promoted.json(), { status: 'authenticated', user: f.database.prepare('SELECT id, username FROM users').get() });
  assert.notEqual(f.currentCookie(), pendingCookie);
  const before = f.database.prepare('SELECT * FROM sessions ORDER BY sid').all();
  const inspected = await f.request('/session');
  assert.equal(inspected.status, 200);
  assert.equal(inspected.headers.get('set-cookie'), null);
  await inspected.json();
  assert.deepEqual(f.database.prepare('SELECT * FROM sessions ORDER BY sid').all(), before);
});

for (const module of ['src/server.ts', 'dist/server.js']) {
  test(`${module} recovers pending and account HTTP sessions across two real process starts`, { timeout: 15000 }, async (context) => {
    const f = await fixture(context);
    await f.signIn('pending-restart-sub');
    const pendingCookie = f.currentCookie();
    await f.request('/csrf', 'GET', undefined, { Cookie: '' });
    await f.signIn('account-restart-sub');
    await f.request('/username', 'POST', { username: 'Restart_Name' });
    const accountCookie = f.currentCookie();
    const user = f.database.prepare('SELECT id, username FROM users').get();
    const before = f.database.prepare('SELECT * FROM sessions ORDER BY sid').all();
    const port = new URL(f.baseUrl).port;
    const probes = [
      { cookie: pendingCookie, view: { status: 'pending_username' } },
      { cookie: accountCookie, view: { status: 'authenticated', user } },
    ];
    await f.stop();
    const script = `
      import assert from 'node:assert/strict';
      import { startServer } from './${module}';
      const { server, shutdown } = await startServer();
      try {
        for (const probe of JSON.parse(process.env.AUTH_TEST_PROBES)) {
          const response = await fetch('http://127.0.0.1:' + process.env.PORT + '/api/auth/session', {
            headers: { Cookie: probe.cookie, Connection: 'close' }, signal: AbortSignal.timeout(2000),
          });
          assert.equal(response.status, 200);
          assert.equal(response.headers.get('cache-control'), 'no-store');
          assert.equal(response.headers.get('set-cookie'), null);
          assert.deepEqual(await response.json(), probe.view);
        }
      } finally {
        await shutdown();
      }
      assert.equal(server.listening, false);
    `;
    const flags = module.startsWith('dist/') ? ['--no-strip-types'] : [];
    for (let round = 0; round < 2; round += 1) {
      const result = spawnSync(process.execPath, [...flags, '--input-type=module', '--eval', script], {
        cwd: new URL('../', import.meta.url),
        env: {
          ...process.env, PORT: port, NODE_ENV: 'test', DATABASE_PATH: f.path,
          GOOGLE_CLIENT_ID: settings.googleClientId, SESSION_SECRET: settings.sessionSecret,
          APP_ORIGIN: settings.appOrigin, TRUST_PROXY_CIDRS: '', AUTH_TEST_PROBES: JSON.stringify(probes),
        },
        encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL',
      });
      assert.equal(result.error, undefined);
      assert.equal(result.signal, null);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
    }
    await f.restart();
    assert.deepEqual(f.database.prepare('SELECT * FROM sessions ORDER BY sid').all(), before);
  });
}

test('production endpoints issue and clear matching Secure cookies behind an explicitly trusted proxy', async (context) => {
  const f = await fixture(context);
  const production = readAuthSettings({
    GOOGLE_CLIENT_ID: settings.googleClientId, SESSION_SECRET: settings.sessionSecret,
    APP_ORIGIN: 'https://game.example.invalid', NODE_ENV: 'production', TRUST_PROXY_CIDRS: '127.0.0.1/32',
  });
  const server = createServer(createApp(createAuthRouter(f.database, production, createSessionMiddleware(f.database, production)), production.trustProxy));
  const shutdown = registerShutdown(server, 3000);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}/api/auth`;
    const headers = { 'X-Forwarded-Proto': 'https', Connection: 'close' };
    const bootstrap = await fetch(baseUrl + '/csrf', { headers });
    assert.equal(bootstrap.status, 200);
    const body = await bootstrap.json();
    assert.ok(typeof body === 'object' && body !== null && 'csrfToken' in body && typeof body.csrfToken === 'string');
    const issued = bootstrap.headers.get('set-cookie');
    assert.ok(issued);
    assert.match(issued, /; Secure/);
    const cookie = issued.split(';')[0];
    const logout = await fetch(baseUrl + '/logout', {
      method: 'POST', headers: { ...headers, Cookie: cookie, Origin: production.appOrigin, 'X-CSRF-Token': body.csrfToken },
    });
    assert.equal(logout.status, 204);
    const cleared = logout.headers.get('set-cookie');
    assert.ok(cleared);
    assert.match(cleared, /^mgf\.sid=;/);
    for (const attribute of ['Path=/api', 'HttpOnly', 'Secure', 'SameSite=Lax']) {
      assert.equal(cleared.includes(attribute), true);
    }
    assert.equal(cleared.includes('Domain='), false);
    const replay = await fetch(baseUrl + '/session', { headers: { ...headers, Cookie: cookie } });
    assert.deepEqual(await replay.json(), { status: 'anonymous' });
    assert.equal(replay.headers.get('set-cookie'), null);
    const insecure = await fetch(baseUrl + '/csrf', { headers: { Connection: 'close' } });
    assert.equal(insecure.status, 403);
    assert.equal(insecure.headers.get('set-cookie'), null);
    await insecure.json();
  } finally {
    await shutdown();
  }
});
