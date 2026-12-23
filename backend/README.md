# Monster Girl Fusion — Backend

A standalone HTTP backend. Features 001 and 002 are complete; feature 004 includes persistent sessions, five protected authentication endpoints, official Google verification, atomic account/progress creation and a minimal frontend. The user reports a successful real-Google manual flow. Batch 4 clean-install and controlled proxy integration checks are complete within the limits in its plan; batch 3 UI review remains open. Catalog loading and the first fusion endpoint are implemented; the fusion frontend remains pending.

Feature 008 adds authenticated `POST /api/monsters/fusions`. It requires an allowed Origin, session CSRF token and JSON body with `firstMonsterId` and `secondMonsterId`. A successful transaction consumes two owned instances and returns `{ outcome: "success", monster: ... }`; a valid pair without a recipe returns `{ outcome: "no_recipe" }` without changes. New HP, ATK and SPD are chosen independently and uniformly among integers within ±10% of their bases; AIM is chosen uniformly among nonnegative integers within ±1 of its base. Fusion and the test-grant command share this creation logic; build the backend before running the test-grant command. Existing instances are unchanged. Repeated requests using consumed instances cannot create another result, but a lost response cannot be reconstructed with certainty. See `../specs/008-fusion-page/plan.md` and `../specs/010-test-monster-variation/` for limits and verification.

Feature 012 batch 1 adds authenticated `POST /api/monsters/:id/release`. It requires the allowed Origin and session CSRF token, takes a UUID in the path and requires no body. A successful transaction deletes the owned monster and returns `{ "resource": "souls", "amount": 8 }` as an example of the resource and amount awarded. The amount is `5 × tier` plus a uniform integer from −2 to +2. Type mapping is in `src/game/monsters.ts`; an unknown type fails without consuming the monster. Responses are no-store: 400 `INVALID_INPUT`, 404 `NOT_FOUND` for absent or foreign monsters, 503 `TYPE_RESOURCE_UNAVAILABLE`, existing 401/403 session and mutation errors, and generic 500 `INTERNAL_ERROR` for unexpected failures. Do not automatically replay a mutation after a lost response; its exact result cannot be reconstructed with certainty. The release frontend is implemented but its integration review remains open. See `../specs/012-monster-discard/plan.md`.

Feature 014's editable `aspect-config.json` is in the backend root, alongside `src/` and `dist/`. Keep it there when packaging the compiled backend: TypeScript compilation does not copy it into `dist/`. The six combat entries are activation probability divisors; the existing `motherly` value is not used by the current egg-reward formula. Values must be positive finite numbers. Source and compiled loading are tested; in-memory combat implements all six combat aspects.

`POST /api/expeditions` requires an authenticated session, allowed Origin, CSRF token and JSON body `{ "monsterIds": ["<owned-monster-id>"], "difficulty": 1 }`. IDs are ordered by formation. On victory or defeat, it returns stages, fatigue and `rewards`: resources granted and eggs with `tier`, `obtained`, `received` and `lost` due to capacity. Resources, received eggs and fatigue commit together. Any aspect adds 50% fatigue. A lost response cannot be recovered or safely retried automatically. Errors include 400 `INVALID_INPUT`, 409 `PARTY_SIZE_EXCEEDED`, `DIFFICULTY_LOCKED` or `MONSTER_UNAVAILABLE`, 422 `NO_ENEMIES`, and 500 `EXPEDITION_ROUND_LIMIT`, plus existing session/security and generic errors. Sustained load and deployed HTTPS remain unverified.

`expedition-rewards-config.json` in the backend root controls the positive integer `resourceMultiplier` and `stagesPerEgg`; it must also accompany `dist/`. Egg rewards use the imported egg catalog and available storage; if creation is needed but the catalog is unavailable, the expedition rolls back.

Disposable HTTP tests also force simulation and partial fatigue-write failures and verify rollback. A test-only interceptor closes the response socket after commit; a second connection observes committed resources, eggs and fatigue while the client receives no response. This does not simulate every real network or proxy failure.

### Manual expedition request

The following uses the development proxy (`http://localhost:5173`) and an already configured backend. Before starting with a database that must be preserved, stop database clients, confirm `DATABASE_PATH` and follow the offline backup procedure below. Startup applies pending migrations automatically. A completed request grants rewards and tires the selected monsters in that database; do not automatically retry if its response is lost.

1. Sign in normally in the browser. In developer tools, locate the `mgf.sid` cookie for the frontend host. In Postman's cookie manager, add it for the same host and `/api` path. Treat the cookie as a credential; do not share it or commit it.
2. Send `GET http://localhost:5173/api/auth/session` and confirm `status` is `authenticated`. Then send `GET /api/auth/csrf` on the same host and session; retain the returned token privately.
3. Send `GET /api/player/monsters` and choose distinct owned instance `id` values, not `speciesId`. The selected difficulty must have imported enemy species.
4. Send `POST http://localhost:5173/api/expeditions` with headers `Origin: http://localhost:5173` (or the exact configured `APP_ORIGIN`) and `X-CSRF-Token: <token>`. Use a JSON body such as `{ "monsterIds": ["<instance-id>"], "difficulty": 1 }`. Preserve the same host and cookie; the array order is the formation.
5. Review the returned log, `fatigue` and `rewards`. If the response is lost, the log may be unrecoverable even though rewards and fatigue were committed. Do not resend automatically. Postman itself has not been exercised in the automated tests; they use isolated HTTP clients and disposable SQLite databases.

The simulation is synchronous and holds a SQLite write transaction while running. One controlled local HTTP test using 30 stages and 50 rounds per stage produced approximately 2.28 MB of JSON and took about 354 ms end-to-end; health responded afterwards. This is one Windows measurement without combat aspects, not a worst-case guarantee, load test, ARM64 result or proof of responsiveness during the request.

## Requirements

- Node.js `>=24.19.0 <25`.
- npm `>=12.2.2 <13`; verified with the recorded `12.2.2`. Commands below use a pinned invocation without changing global npm.
- Install dependencies on the machine/platform where they will be used. Do not copy Windows `node_modules` to Linux.

Direct versions are pinned in `package.json` and transitive versions in `package-lock.json`. Runtime dependencies are Express `5.3.0`, `better-sqlite3` `13.1.1`, and approved auth additions `express-session` `1.19.0`/`google-auth-library` `11.3.4`. Development dependencies are TypeScript `7.0.2`, `@types/express` `5.0.6`, `@types/node` `24.19.2`, `@types/better-sqlite3` `9.6.0` and `@types/express-session` `1.19.0`. The driver includes native platform binaries. Its packaged Windows x64 binary loads without compilation; Linux ARM64 execution remains unverified. The approved script policy below prevents automatic native compilation fallback.

### Authentication backend — batches 1–2 complete

`src/auth.ts` defines session types/deadlines/cookie policy and small security helpers. **Real startServer requires GOOGLE_CLIENT_ID, SESSION_SECRET and APP_ORIGIN**. PORT is checked first, then auth settings, before SQLite is opened. No .env is read on module import; development optionally loads it through Node, compiled startup does not. Do not copy fake test secrets into real configuration. See .env.example: its blank SESSION_SECRET deliberately requires a private generated value, and its Google ID placeholder must be replaced with your web client ID.

`src/session-store.ts` provides SQLiteSessionStore using only the caller's existing connection and migrated sessions table. Construction removes expired rows; get rejects expired/corrupt state, set saves a validated absolute deadline, destroy is idempotent, and touch never refreshes expiry or rewrites identity. Expired rows are cleaned on writes/access; no timer exists. The adapter never creates tables, initializes accounts, opens/closes connections or owns the server.

Feature 005 batch 1 adds `GET /api/player/summary`: a read-only authenticated summary shaped as `{ "resources": { "crystals": 0, "mushrooms": 0, "souls": 0 }, "monsterCount": 0 }` (values shown only as examples). `src/session-middleware.ts` shares the existing session configuration and Store between auth and player routes; the reusable account guard takes identity only from a live complete session and checks the account/progress. Anonymous, pending, expired or deleted accounts receive 401 `AUTHENTICATION_REQUIRED`; storage or missing-progress failures remain safe 500. Responses are no-store; reads do not renew session expiry or change balances. No user ID is accepted as authorization input, no schema migration was needed, and the frontend is not connected yet. Six disposable SQLite/HTTP tests cover per-account isolation, refresh, errors, logout and simulated HTTPS; full backend suite 334 passed/two Windows POSIX skips. Deployed HTTPS and Linux ARM64 remain unverified.

`src/routes/auth.ts` builds the router/session middleware after migrations. It applies no-store responses, rejects insecure production auth requests and uses host-only mgf.sid cookies (path /api, HttpOnly, SameSite=Lax, Secure in production), resave:false/saveUninitialized:false/rolling:false. Restored session cookies retain their absolute deadline. `setSessionDeadline()` also replaces that session instance's idle `touch()` with a no-op returning the instance, so time spent in a handler cannot slide the emitted cookie expiry; the method is omitted from JSON and reapplied on restoration or explicit deadline initialization. A deadline passing between Store read and middleware destroys the expired session without regenerating/saving an empty replacement. Controllers tolerate absence and explicitly create a security context only for CSRF bootstrap or an identity transition. An anonymous session inspection does not allocate a cookie or row.

Authenticated sessions expire after seven days absolutely; pending identities and anonymous CSRF contexts expire after fifteen minutes. Reads do not extend these deadlines. Sessions and player records share the configured persistent SQLite database, so backups must protect both; changing SESSION_SECRET invalidates existing signed cookies. The current design is for one backend using local SQLite, not unreviewed multi-replica sharing.

`src/controllers/auth.ts` owns HTTP/session handling; `src/services/auth.ts` owns Google verification, username rules and SQL. Google verification uses the official library with explicit audience and only the two Google issuers, requires a bounded nonblank sub, valid bounded email, email_verified=true and unexpired numeric exp. The shared verifier retains the library certificate cache. Transport timeout is 5000 ms with retryConfig.retry=0 (the library's certificate call otherwise enables retries); transport rejection maps to a fixed safe 503, token/claim rejection to 401. No Google token/profile/error dump is logged or returned. Tests use local RSA signatures plus controlled certificate responses/fetches. The actual client/transport pipeline is checked for cache reuse, safe failure and a five-second AbortSignal without retry, not real Google account/network availability.

First verified access persists only pending sub/email, not a users row. Username completion uses an IMMEDIATE transaction, rechecks sub, validates trimmed 3–20 ASCII letters/numbers/underscores with at least one alphanumeric, then inserts users/progress together. DB NOCASE uniqueness settles name collisions. Resources and three upgrade levels start at 0, highest_expedition_difficulty at 1, starters_granted_at at NULL; no inventory or starter grant. Existing accounts are never renamed/reset, and missing progress is an integrity error, not silently repaired. Identity transitions regenerate SID/CSRF and await save. Failed replacement destroys the new request context and clears its cookie to prevent response-time retry; a committed account survives a later session failure and reverified login recovers it. Session inspection re-reads users/progress, invalidates missing accounts, and promotes a pending identity completed elsewhere. Google sign-in rechecks the stored original SID after asynchronous verification before promotion.

#### Auth HTTP contract

All paths below use `/api/auth`, no-store responses and the existing `{ error: { code, message } }` envelope. Session views are `{ status: 'anonymous' }`, `{ status: 'pending_username' }` or `{ status: 'authenticated', user: { id, username } }`; never email, resources or provider tokens. Mutations require exact APP_ORIGIN plus X-CSRF-Token from the stored live session. GET csrf permits normal same-origin requests without Origin but rejects conflicting Origin/cross-site or same-site fetch metadata. No permissive CORS is enabled.

| Method/path | Input | Success |
| --- | --- | --- |
| GET `/session` | Cookie only | 200 session view; no allocation for an anonymous read. |
| GET `/csrf` | Cookie; same-origin metadata when present | 200 `{ csrfToken }`; saves a new fifteen-minute context only when needed, no renewal on reads. |
| POST `/google` | JSON `{ credential }` | 200 pending or authenticated view after Google verification and saved SID/CSRF renewal. |
| POST `/username` | JSON `{ username }` | 200 authenticated view after atomic creation/recovery and saved renewal; signed-in same-name/case-insensitive repeats preserve stored spelling, different names are rejected. |
| POST `/logout` | No payload required | 204 after destroying the server session and clearing matching cookie attributes. Does not sign out of Google globally. |

Google/username bodies must be single-field JSON objects, maximum 16 KiB. Safe failures: 400 INVALID_INPUT/INVALID_JSON/INVALID_USERNAME; 401 SESSION_EXPIRED/INVALID_GOOGLE_TOKEN/PENDING_IDENTITY_REQUIRED; 403 ORIGIN_REJECTED/INVALID_CSRF_TOKEN (or HTTPS_REQUIRED); 409 ALREADY_AUTHENTICATED/USERNAME_TAKEN/USERNAME_PERMANENT; 413 BODY_TOO_LARGE; 415 UNSUPPORTED_MEDIA_TYPE; 503 GOOGLE_UNAVAILABLE. Unexpected persistence/integrity failures remain generic 500 INTERNAL_ERROR. A network/storage failure is not an anonymous-success response. These are implemented contracts, not proof that every failure scenario has been tested yet.

`createApp()` remains usable without auth for HTTP-only tests; real startup supplies the router and explicit proxy allowlist. Health is registered before sessions and stays public, even in production, with no SQL/session access per request. Trust defaults to disabled. Only explicitly configured proxies may supply trusted HTTPS information; production /api/auth rejects plain HTTP/untrusted forwarded headers. This is code-level verification, not a deployed Caddy/HTTPS setup. Store initialization/bind failures close the single owned SQLite connection; normal shutdown still drains HTTP before closing it once.

Task-1 verification: types/build and full suite **238 passed / two Windows POSIX skips / zero failures** (240 total), using disposable databases only. New tests cover settings/trust/CSRF/cookie-deadline helpers and Store persistence/expiry/errors/ownership/callback behavior; not HTTP auth integration. Audit reports zero vulnerabilities at check time. Installation preserved all previously locked versions and the SQLite deny policy; no new script exception/native compilation. npm warns that transitive node-domexception 1.0.0 (from the Google dependency tree) is deprecated; no replacement/override was introduced. New clean/runtime-only packaging and Linux ARM64 checks remain later feature-004 work; earlier foundation results below are historical evidence, not proof of this unfinished auth feature.

Task-2 verification: typecheck/build and full suite **246 passed / two POSIX skips / zero failures** (248 total). Eight new cases cover required-setting rejection before DB/HTTP, Store-construction cleanup, health/anonymous-prefix bypass/no allocation, real middleware persistence/nonrolling reads through test-only probe routes, and production HTTPS rejection/explicit-trust secure cookies. Existing source/compiled startup/restart/DB failures/draining/forced-close tests still pass after explicit fake-auth env isolation. All test DB/cache fixtures were removed and inherited player storage was unused. No production probe endpoint or real .env change. Task 3 was still pending at that checkpoint; results below complete it.

Task-3 verification (2026-11-16, Windows x64/Node 24.19.0/npm 12.2.2): typecheck/build and full suite **264 passed / two POSIX skips / zero failures** (266 total). Eighteen additional cases cover all three session states across HTTP-listener/SQLite close/reopen, nonrenewing reads/changes and exact expiry, invalid/unsigned/missing cookies, corrupt state/deadline mismatch and safe storage errors, untrusted peers despite a configured proxy range, expiry races, slow new/restored/regenerated cookies, a pending session save during shutdown, transactional cleanup rollback and expired-row deletion failure. Test-only probes do not verify Google or authorize a real account. The tests exposed and fixed empty-session regeneration at the expiry boundary and response-time idle-cookie extension. A failed save may reissue the unchanged existing SID cookie through express-session; HTTP remains a generic no-store 500 and SQLite identity/deadline stay unchanged, not a successful login. All owned DB/cache fixtures were cleaned and inherited player storage was unused. Batch 1 is complete, not the full authentication feature. Real Google, deployed HTTPS/proxy, POSIX signal delivery, Linux ARM64 and new clean/runtime-only installations remain outside this verification.

Batch-2 task-1 checkpoint (2026-11-16): typecheck/build/full suite **272 passed / two POSIX skips / zero failures** (274 total). Eight focused endpoint tests covered the initial guarded flow, values/no grants, SID/CSRF renewal/logout, preservation/permanence, rollback and basic recovery. Tasks 2–3 were still pending at that checkpoint; the following results complete them.

Batch-2 completion (2026-11-16, Windows x64/Node 24.19.0/npm 12.2.2): **328 passed / two POSIX skips / zero failures** (330 total), typecheck/build passed before compiled tests. Added 56 cases (64 endpoint tests total) covering invalid signature/audience/issuer/time/sub/email/verification claims; controlled actual transport HTTP failure/cache reuse/five-second abort/no retry; all mutation Origin/CSRF guards and stale-cookie/token replay; bootstrap metadata; malformed/scalar/extra/type/empty/16KiB-byte/UTF-8/charset bodies; username boundaries/NOCASE/permanence and concurrent same-sub HTTP confirmations; pending/account listener/DB and real source/compiled process restarts; exact expiry/deleted-account/missing-progress rejection; pending-save failure, failed logout with explicit retry and invalidation while Google is held; minimal/no-store/safe responses/logs and matching production Secure-cookie issuance/clearing behind an explicitly trusted proxy simulation. Existing transaction rollback, committed-account save recovery, startup failure and draining/forced-close regression tests remain passing. No production code changes were required for tasks 2–3. All owned DB/cache roots cleaned; inherited player path unused. Real .env and user annotations/formatting untouched. No new dependencies/migrations/frontend/infra work. Real Google account/popup/network, deployed TLS/proxy, Linux ARM64 and new clean/runtime-only packaging remain unverified; real POSIX signals are skipped on Windows. Concurrent confirmations exercise the current single backend, not a multi-replica deployment.

## Install and develop

Use npm 12, not npm 11: npm 11 synthesizes an unwanted `node-gyp rebuild` for this driver's lock-loaded metadata. The approved fix is `allowScripts: { "better-sqlite3": false }` in `package.json`, enforced by npm 12. It uses the packaged native binary rather than an install script. No manual `gypfile` lock metadata or global `ignore-scripts` setting is used.

npm 12 blocks dependency installation scripts unless approved. Review future script-dependent packages individually; do not blanket-approve scripts. If a compatible driver binary is missing, stop and review platform/driver support: this policy intentionally provides no automatic source-build fallback. A separately approved source build would need native build tools and a revised script policy.

From the repository root:

```sh
cd backend
npx --yes npm@12.2.2 --version
npx --yes npm@12.2.2 ci
```

All remaining commands run from `backend/`. `ci` uses the existing lockfile and replaces `node_modules`; it does not update dependency versions. `packageManager` records a version, but does not automatically replace your global npm. Use the pinned invocation throughout, or an independently managed matching npm installation. Download access to the npm registry is needed when the pinned tool/packages are not cached.

### Optional local configuration

If you do not already have `.env`, copy the example. Do not overwrite existing local settings.

PowerShell:

```powershell
Copy-Item .env.example .env
```

POSIX shell:

```sh
cp .env.example .env
```

The example contains:

```dotenv
PORT=3000
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
APP_ORIGIN=http://localhost:5173
SESSION_SECRET=
```

`.env` is ignored by Git; `.env.example` is safe to share. Replace the client-ID placeholder and generate a stable private SESSION_SECRET locally before startup (see the example's command). No Google client secret/service account is needed. Never commit real secrets.

#### Local Google setup

1. In [Google Auth Platform → Clients](https://console.developers.google.com/auth/clients), create/select a project and a **Web application** OAuth client. Complete its Branding name/support-email settings; configure Audience/test access as required by your project's current mode. No Drive/Gmail scopes are needed.
2. Add `http://localhost` and the actual frontend origin, normally `http://localhost:5173`, to **Authorized JavaScript origins**. The planned GIS callback flow does not need a redirect URI. Follow [Google's current setup guide](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) for console requirements.
3. Put that public client ID in backend GOOGLE_CLIENT_ID. APP_ORIGIN must be the exact frontend scheme/host/port without a trailing slash, not the API address. Keep a stable private SESSION_SECRET generated by `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`; do not share it. Changing it invalidates existing signed cookies without deleting accounts.
4. For local HTTP leave TRUST_PROXY_CIDRS unset and do not enable NODE_ENV=production. Keep any existing DATABASE_PATH. Restart `npx --yes npm@12.2.2 run dev` after changing backend/.env. `npm start` expects process environment and does not automatically load .env.

The frontend uses `VITE_GOOGLE_CLIENT_ID` with the same public client ID; this is not a secret. Configuring the backend alone is not a browser login test. Production HTTPS/proxy setup still requires separate approval.

Start development:

```sh
npx --yes npm@12.2.2 run dev
```

This executes `node --env-file-if-exists=.env --watch src/index.ts`:

- Node loads the optional local `.env`; missing files do not prevent startup.
- Existing process environment variables override file values.
- Imported TypeScript source changes restart the application without a manual build.
- Restart development manually after editing `.env`; automatic reload of that file is not promised.
- Native TypeScript execution does not check types. Run the typecheck separately.

Use Ctrl+C in the terminal to request shutdown. Do not run development and compiled startup on the same port simultaneously.

## Configuration

### Manual monster catalog and test data

The owner edits `src/database/monster-catalog.json`; its existing example records are placeholders. Build first, then explicitly select an **existing** database and the JSON file. Review the paths and back up any data to preserve:

```powershell
npx --yes npm@12.2.2 run build
node dist/database/import-catalog.js --database "C:\path\to\test.sqlite" --catalog "src/database/monster-catalog.json" --replace-recipes
node src/database/grant-test-monsters.mjs --database "C:\path\to\test.sqlite" --username "YourTestUsername"
```

The importer upserts species and **replaces all recipes** with the JSON's recipes in one transaction; omitted species are retained. Empty monster arrays and invalid/conflicting recipes are rejected. Relative asset paths such as `monsters/slime.png` are stored as `/monsters/slime.png`; place the actual assets under `frontend/public/monsters/`. Existing instance stats, users and progress are not reset. Neither script runs at server startup or migrates storage. Granting test monsters adds one per species on every run and does not mark starters as granted; it rejects `NODE_ENV=production`, but that setting alone cannot prove the database is safe to use. Verify the selected path; do not deploy the test-grant tool. The JSON is not automatically copied to `dist`, so provide it explicitly. These tools were tested on disposable databases; Linux ARM64 remains unverified.

### Manual enemy catalog

Edit `src/database/enemy-catalog.json`; its single `example_enemy` is a placeholder, not game content, and its example image is not provided. Each `enemies` entry has `id`, `name_en`, `name_es`, `tier` (1–4), `type`, `aspect` (text or null), `base_hp`, `base_atk`, `base_spd`, `base_aim` and `image_path`. The JSON `tier` is stored as `enemy_species.difficulty`. HP must be positive; the other stats must be nonnegative safe integers. Paths are local frontend asset paths; relative paths such as `enemies/example.png` are stored as `/enemies/example.png`. Place images under `frontend/public/`; the importer does not check whether files exist.

**The JSON is the complete enemy catalog:** every successful import deletes existing enemy definitions omitted from it. An empty list is rejected. Stop the backend and other database clients, make a verified backup of any database to preserve, and review the complete JSON and destination path before importing. Test first with disposable storage:

```powershell
npx --yes npm@12.2.2 run build
node dist/database/import-enemy-catalog.js --database "C:\path\to\test.sqlite" --catalog "src/database/enemy-catalog.json" --replace-enemies
```

The command requires the explicit replacement flag, an existing migrated database and a valid nonempty catalog. It validates before writing and performs updates and deletions in one transaction; failure rolls back all changes. It does not migrate the database, import automatically at startup or modify other game domains. The JSON is not copied to `dist`, so provide its path explicitly. Tests used disposable SQLite; Linux ARM64 remains unverified. See `../specs/013-enemy-catalog/plan.md`.

### Manual egg catalog

Migration 3 creates an empty `egg_types` table; it does not import data or alter existing eggs. Before starting the new backend against an existing database, stop the server and make a verified backup. After migration, import the four definitions explicitly into the selected database:

```powershell
npx --yes npm@12.2.2 run build
node dist/database/import-egg-catalog.js --database "C:\path\to\test.sqlite" --catalog "src/database/egg-catalog.json"
```

The import validates exactly four distinct tiers, local image paths and six positive minute values per tier, then updates all four definitions in one transaction. It does not check that image files exist, delete eggs, modify their timestamps, or change monster recipes. Reimporting changes type images and durations for future eggs; existing egg timestamps remain unchanged. `eggs.tier` has no foreign key to `egg_types`; egg operations reject an incomplete catalog. The JSON is not copied to `dist`. Test against disposable storage first; the command above does not migrate the database or grant eggs. See `../specs/011-egg-page/plan.md`.

After building and importing the egg catalog into a disposable database, grant test eggs locally:

```powershell
node src/database/grant-test-eggs.mjs --database "C:\path\to\test.sqlite" --username "YourTestUsername"
```

The command adds at most one egg of each tier, starting at tier 1, until the player's egg capacity is full; it reports how many were added. It requires the existing user, progress and all four egg types and rejects `NODE_ENV=production`. This setting does not prove a database is safe: verify the selected path. There is no HTTP test-grant endpoint; the egg frontend remains pending.

### Egg HTTP contract

These routes require an authenticated session, identify the owner from that session and return `Cache-Control: no-store`. Both POSTs require the allowed Origin and session CSRF token; neither needs a request body.

| Method/path | Success response |
| --- | --- |
| GET `/api/eggs` | `{ eggs: [{ id, tier, imagePath, createdAt, readyAt }], capacity, serverTime }` |
| POST `/api/eggs/:id/hatch` | `{ monster }` for the persisted monster. |
| POST `/api/eggs/:id/discard` | `{ resources: { crystals, mushrooms, souls } }` with the amounts awarded. |

Timestamps are milliseconds. Errors use the existing `{ error: { code, message } }` envelope: invalid ID is 400 `INVALID_INPUT`; an absent or foreign egg is 404 `NOT_FOUND`; an unready egg or full monster capacity is 409 `EGG_NOT_READY` or `MONSTER_CAPACITY_FULL`; missing catalog or eligible species is 503 `CATALOG_UNAVAILABLE` or `NO_ELIGIBLE_SPECIES`. Session, Origin and CSRF errors use the existing authentication responses; unexpected failures remain generic 500 `INTERNAL_ERROR`. A lost mutation response cannot be reconstructed with certainty and must not be retried automatically; see the approved recovery limits in the plan.

| Variable | Default | Validation |
| --- | --- | --- |
| `PORT` | `3000` when absent | Digits representing a safe integer between 1 and 65535. Empty, whitespace, fractional, signed, exponent, hexadecimal, out-of-range, and trailing-junk values are rejected. |
| `NODE_ENV` | Unset | Exact `production` enables the stricter database path requirements. |
| `DATABASE_PATH` | `backend/data/game.sqlite` outside production | Nonempty disk path without surrounding whitespace; production requires an explicit absolute path. Custom parents must exist. See storage rules below. |
| `GOOGLE_CLIENT_ID` | Required | Google web client ID used as the exact ID-token audience. No client secret/service account is needed. |
| `SESSION_SECRET` | Required | Stable private signing secret with at least 32 non-padding characters; generate 32 random bytes as 64 hex characters locally. Never commit or send it in chat. |
| `APP_ORIGIN` | Required | Exact HTTP(S) browser origin, including actual frontend port, no path/credentials. Production requires HTTPS. |
| `TRUST_PROXY_CIDRS` | Unset/disabled | Comma-separated explicit IP/CIDR allowlist only; no wildcards/hop counts/blanket aliases or /0. Do not enable unless the actual proxy is controlled and backend exposure is understood. |

There is no automatic fallback to another port. An invalid port or occupied address produces an error and unsuccessful exit status without a successful-startup message.

Example process overrides:

```powershell
$env:PORT = "4000"
npx --yes npm@12.2.2 run dev
# Remove this override when no longer wanted:
Remove-Item Env:PORT
```

```sh
PORT=4000 npx --yes npm@12.2.2 run dev
```

The server uses Node's default bind address: unspecified IPv6 when available, otherwise unspecified IPv4. It may be reachable beyond loopback. This is **not** a production network-exposure setup; do not expose it publicly without a separately reviewed deployment/security configuration. Express proxy trust remains disabled.

### SQLite storage — feature 002

`src/database/database.ts` exports `resolveDatabasePath(value, nodeEnv)` and `openDatabase(value, nodeEnv)`. `startServer` validates PORT first, passes `process.env.DATABASE_PATH` and `process.env.NODE_ENV` to the connection module, then runs migrations before creating/binding HTTP. Importing the modules does not open SQLite. Running `npm run dev`/`npm start` now initializes persistent storage; inspect any existing unfamiliar file before using that path. Implementation checks use temporary storage only.

- Nonproduction with an absent path resolves to `backend/data/game.sqlite`; opening that default creates its parent directory if necessary. No such workspace file is created by the tests.
- Explicit relative paths resolve against the package; their parent must already exist. Production requires an explicit absolute path.
- Empty/whitespace and in-memory paths are rejected; normalized lexical paths inside source/build/dependency directories are blocked, including `..` traversal. DATABASE_PATH is trusted operator configuration: symbolic links/junctions and real target locations are not inspected. Operators must keep actual storage outside code/build/dependency directories, including when using links. Directory targets, missing custom parents, permission problems and invalid database files are left to the driver's normal errors; no explicit regular-file preflight is performed.
- Opening enables and verifies foreign keys, WAL, FULL synchronization, and a 1,000 ms busy timeout. The caller owns the returned native connection and must close it. Initialization failure attempts to close an acquired connection.
- `src/database/migrations.ts` exports the ordered migration definitions and `runMigrations(database)`. The runner creates the history table plus eight empty domain tables and seven explicit indexes. It runs only when explicitly called, not when opening/importing a connection.
- All domain columns are required except species aspects and `player_progress.starters_granted_at`. Username selection must precede future account insertion. Resources/levels are nonnegative; difficulty codes are 1–4; `normal` is an accepted type identifier, not a default. Recovery uses `tired_until` only.
- `startServer` owns the connection, closes it on migration/bind failure, and supplies database cleanup to HTTP shutdown. Direct callers of `openDatabase`/`runMigrations` still own their connection and must close it themselves.

The implementation sequence and results are in [`../specs/002-database-foundation/plan.md`](../specs/002-database-foundation/plan.md). Do not use unfamiliar player storage for connection experiments. A failed open may leave an empty SQLite file or sidecars; no fallback path is chosen. A failed HTTP bind may leave a successfully migrated database; it closes the connection, not deletes the file.

### Migration rules

`runMigrations` uses one immediate transaction for history bootstrap, validation and all pending migrations. A failure rolls back the pending batch, including a newly created history table, while preserving earlier committed versions. An up-to-date database is a no-op for schema/data/history rows. Unknown existing schemas or missing/gapped/newer/changed history are rejected rather than adopted or repaired.

Migration SQL lives in TypeScript strings and compiles with the existing build. SHA-256 checksums normalize line endings to LF. Append a new ordered migration for a future schema change; never edit applied SQL, erase history, or reset player storage to bypass an error. There is no migration CLI, down migration, schema-fingerprint framework, or automatic repair. Tests can pass an explicit migration list to exercise next-version/failure cases; this is not runtime configuration. Checksums detect changes to migration SQL/history, not arbitrary manual schema tampering.

Current schema history has two versions. Migration 1 is unchanged; migration 2 (`add_species_localized_names`) adds required, nonempty `name_en` and `name_es` to `monster_species` and `enemy_species`. Names are shared catalog display data, not fields on owned monsters; no `enemies` instance table, translation table, defaults or real catalog entries are added. Existing version-1 databases with empty catalogs upgrade without changing player rows/history. If either species table already contains unnamed rows, the migration fails atomically rather than invent translations or discard data; agree a real naming/data migration before upgrading that database. No local `backend/data/` existed during this update, so no developer database was opened/created. Normal startup will apply pending migrations to the configured database; unfamiliar existing storage still requires review first.

## Check, build, and start compiled code

```sh
npx --yes npm@12.2.2 run typecheck
npx --yes npm@12.2.2 run build
npx --yes npm@12.2.2 test
```

Build **before** testing: subprocess and module-parity tests require current `dist/index.js`, `dist/database/database.js` and `dist/database/migrations.js`. Rebuild after source changes so those tests exercise current code.

All child tests receive their own absolute DATABASE_PATH with an existing temporary parent directory, overriding inherited configuration. Async-child cleanup stops/waits for the child before removing storage; short synchronous regression children also have a bounded timeout and finish before storage is removed. The full suite now passes. Point TEMP/TMP to disposable test storage when needed; tests do not load the real `.env`. Pure HTTP/port checks still do not open SQLite. npm/Node may create a compile cache under TEMP independently of test databases.

Then, with development stopped or a different port configured:

```sh
npx --yes npm@12.2.2 start
```

`npm start` executes `node dist/index.js`. It does **not** read `.env`; provide process environment variables. Nonproduction uses the default port/storage when absent; production requires an explicit absolute DATABASE_PATH with an existing parent directory.

For an explicit local compiled run that loads `.env`:

```sh
node --env-file=.env dist/index.js
```

The explicit `--env-file` command requires that file. Production should receive configuration from its runtime environment, not depend on a developer's local file. `NODE_ENV=production` can be supplied by that environment for Node/Express conventions; it does not load configuration files or add infrastructure.

### Runtime-only installation

Build in an environment containing development dependencies. A **separate runtime directory** needs only `package.json`, `package-lock.json`, and `dist/`, plus its installed runtime dependencies:

```sh
npx --yes npm@12.2.2 ci --omit=dev
npx --yes npm@12.2.2 start
```

There is no need to ship `src/`, tests, TypeScript, a development loader, or `.env`. Do not omit development dependencies before attempting to compile. Docker, Caddy, HTTPS, firewall rules, and cloud deployment are outside this feature.

This procedure passed in a separate Windows x64 directory with a temporary absolute DATABASE_PATH, production mode and TypeScript execution disabled. It loaded both migrations, served health/404 and preserved schema/history/probe data across restart. Supply production configuration before starting, for example (the directory is illustrative and must already exist):

```sh
NODE_ENV=production DATABASE_PATH=/var/lib/monster-girl/game.sqlite PORT=3000 npx --yes npm@12.2.2 start
```

Also supply GOOGLE_CLIENT_ID, SESSION_SECRET and an HTTPS APP_ORIGIN through the runtime environment before this production command. They are omitted from the inline example to avoid embedding secrets; compiled start does not read the developer .env.

On PowerShell, assign `$env:NODE_ENV`, `$env:DATABASE_PATH` (an absolute Windows path) and `$env:PORT` before the same start command. These are configuration examples, not a deployment setup; Linux ARM64 remains unverified. Give the backend account read/write/create access to its private persistent directory, including WAL/SHM files. Keep storage on a local filesystem, separate from releases and `dist/`, and retain the same path across rebuilds/restarts. Do not place WAL storage on a network share or run multiple backend writers as an unreviewed scaling strategy.

### Backup and recovery

This MVP uses a manual **offline** backup, not a live-backup service:

1. Stop the backend and every other SQLite client; wait for process exit and connection closure. Do not copy while a watcher or database browser can reopen/write the file.
2. Copy the whole dedicated database directory to a new private backup location, preserving filenames and any `-wal`, `-shm` or journal sidecars still present. A clean last close normally checkpoints/removes WAL/SHM; if they remain, do not delete them or separate the database from its WAL. Copying only the main file while WAL is active can lose committed data.
3. Record the application revision/migration versions, Node/npm versions and configured database filename with the backup. Keep backups outside the repository, release/build directories and public assets; restrict access because future backups will contain private player/session data. Back up runtime secrets separately with appropriate protection, never in Git.
4. To restore, keep all clients stopped. Preserve the current directory separately for investigation. Restore the entire selected backup into an empty dedicated directory, without mixing it with stale WAL/SHM files. Preserve its original database/sidecar filenames and grant the backend account directory access.
5. Point DATABASE_PATH to the restored absolute path and use code matching its migration history. Start once, inspect startup logs and check `/api/health`; health alone is not a data-integrity check. Verify expected records and history on an isolated copy before using an unfamiliar backup. Newer code may apply pending migrations; take a backup first. Older code rejects newer history. Never edit history, rerun old SQL manually, or erase data to bypass rejection.

If startup fails, stop and preserve the files/logs; investigate the path, permissions, native binary and history error rather than choosing an empty replacement database. Populated unnamed version-1 catalogs require an agreed naming/data migration as described above. WAL/FULL and regression tests do not certify every filesystem, power-loss scenario or backup restore; no restore drill against real player data was performed.

## HTTP behavior

### Health

`GET /api/health` returns HTTP `200` with:

```json
{ "status": "ok" }
```

This checks the responding HTTP process only; it runs no SQL and creates no sessions or files per request. Startup requires successful database initialization, but health does not recheck ongoing database state.

With the server running on port 3000, open `http://localhost:3000/api/health` in a browser or use:

```powershell
Invoke-RestMethod http://localhost:3000/api/health
```

```sh
curl -i http://localhost:3000/api/health
curl -i http://localhost:3000/missing
```

### Errors

Unknown routes return HTTP `404`:

```json
{ "error": { "code": "NOT_FOUND", "message": "Route not found." } }
```

Unhandled request errors before a response starts return HTTP `500`:

```json
{ "error": { "code": "INTERNAL_ERROR", "message": "Internal server error." } }
```

These responses use `application/json; charset=utf-8`. Internal errors produce a fixed diagnostic log rather than dumping request data or the full error object. Private error messages, stacks, and attached properties are not returned. Once response headers have been sent, the handler delegates to Express; it cannot replace the existing response and the connection may be closed instead. No public endpoint deliberately triggers an error.

## Source map

| File | Responsibility |
| --- | --- |
| `src/app.ts` | `createApp`, health, 404 fallback, and exported error handler. No listener starts on import. |
| `src/server.ts` | `readPort`, SQLite startup ownership, HTTP readiness and `registerShutdown` with database cleanup after HTTP. |
| `src/index.ts` | Executable entry point and startup-failure exit status. |
| `src/database/database.ts` | Explicit SQLite path validation/open/settings; called by startup before migrations/HTTP. |
| `src/database/migrations.ts` | Initial nine-table schema, checksums/history and transactional runner; called explicitly by startup. |
| `src/auth.ts` | Explicit auth settings, session types and security/cookie-deadline helpers. |
| `src/session-store.ts` | Borrowed-connection persistent sessions adapter, supplied to the auth router at startup. |
| `src/routes/auth.ts` | Auth-prefix protocol/cache/session middleware, origin/CSRF/body guards, five routes and safe auth/parser errors. |
| `src/controllers/auth.ts` | HTTP input/session inspection, renewal/save/cleanup, minimal responses and logout. |
| `src/services/auth.ts` | Official Google verification, username rules, account/progress lookups and atomic registration SQL. |
| `tests/app.test.ts` | Application isolation and HTTP response contracts. |
| `tests/server.test.ts` | Port validation, source/compiled subprocesses, draining, timeout, repeated shutdown, and platform-aware signal tests. |
| `tests/database.test.ts` | Temporary connection/path/settings checks plus schema constraints, migration history, rollback and source/compiled parity. |
| `tests/auth.test.ts` | Focused settings/trust/CSRF/protocol/cookie-deadline helper tests. |
| `tests/session-store.test.ts` | Disposable session persistence, deadlines, malformed state, ownership and callback/error tests. |
| `tests/auth-endpoints.test.ts` | Focused real endpoint flows using local RSA-signed tokens and controlled Google certificates, plus atomicity/session-failure recovery. |
| `tsconfig.json` | Strict checking of source and tests without emitting output. |
| `tsconfig.build.json` | Emits application source only into `dist/`, not tests. |

TypeScript uses ESM/NodeNext, explicit relative `.ts` imports rewritten to `.js` at build time, and erasable syntax compatible with Node. Avoid enums, parameter properties, and path aliases that require a development transformer. No empty domain-layer directories, ORM, global configuration framework, or custom test framework is included.

## Shutdown

`SIGINT`/`SIGTERM` request a guarded close: stop accepting new connections, allow active requests to finish, and force-close remaining HTTP connections after 10 seconds. Repeated shutdown calls share one promise. Timers and owned signal listeners are removed; signal-triggered shutdown failure sets an unsuccessful exit status.

`registerShutdown(server, timeoutMs, closeDatabase)` keeps the third argument optional for HTTP-only callers. Startup supplies one synchronous SQLite-close callback. It runs once after HTTP close completion, including forced closure; the timeout remains a failure even after connections close. Database-close failure rejects shutdown; combined HTTP/timeout and DB-close failures retain both errors in AggregateError. Listeners/timer are removed even if cleanup throws. A native-close error is reported, not a promise that a failing driver can always release its handle.

Idle persistent connections can affect how long the close takes. The controlled draining test uses `Connection: close`; it does not certify immediate completion for arbitrary keep-alive clients. Shutdown does not replace future database transactions or a safe retry policy.

Windows `child.kill('SIGINT')`/`child.kill('SIGTERM')` force termination rather than exercise POSIX handlers. The suite explicitly skips those two real-signal tests on Windows while still running direct lifecycle tests. Automated real POSIX delivery remains unverified until run on Linux/macOS; forced cleanup of test processes is not evidence of graceful signal handling.

## Verification and limits

The final batch-4 result below is current. Earlier entries are historical snapshots, including their then-pending tasks and former path-policy guarantees.

Feature 001 baseline, verified on **2026-11-11, Windows x64, Node 24.19.0 / npm 11.17.0** (before adopting the SQLite dependency):

- Clean `npm ci`, typecheck, build, and full suite: **37 passed, two POSIX-signal skips, zero failures**.
- Both full and isolated runtime-only installs reported zero vulnerabilities at check time; this is not a permanent security guarantee.
- Source and compiled startup, port validation/bind failures, health, JSON errors, no session cookies, and controlled error-leakage checks.
- Direct active-request draining, shortened forced deadline, repeated shutdown, and signal-listener cleanup.
- Isolated `npm start` with only package files, `dist/`, and runtime dependencies; no source, `.env`, compiler, or development types. Health/404 passed with TypeScript execution disabled.
- Isolated `npm run dev` loaded a safe fixture `.env`, restarted after a source edit, and restarted again after byte-exact restoration. Workspace code/config/test fingerprints were unchanged. All temporary process trees stopped and their HTTP ports closed.

Feature 002 batches 1–2, checked through **2026-11-12** on the same platform/toolchain: pinned driver/types installed; typecheck/build pass; full suite **147 passed, three skipped, zero failures** (150 total). The 37 connection cases cover default/custom/production/invalid paths, source/compiled resolution, prohibited roots/traversal/directory aliases, settings, persistence and initialization-failure cleanup. Another 74 cases verify the nine-table schema, constraints/indexes, required/nullable fields, numeric bounds, JSON, canonical recipes, RESTRICT relationships, no-op/persistence, new versions, transactional rollback, incompatible/unknown history and compiled/source migration parity. All records are disposable probes; no game roster or developer data is created. A file-symlink case skips on Windows EPERM (requires Developer Mode or elevation); directory-junction tests passed. The other two skips are POSIX signals. The dependency install reported zero vulnerabilities; this batch added no dependencies. Linux ARM64, real POSIX signals and file-symlink protection on this host remain unverified. Runtime-only packaging with the adopted native dependency and lifecycle integration remain pending; the earlier runtime-only result does not verify this unfinished feature.

Feature 002 batch 3 task 1, **2026-11-12**: typecheck/build pass; selected direct server tests **37 passed / two POSIX skips**, app/database suites **115 passed / one file-symlink skip**. Combined **152 passed / three skipped / zero failures** across the selected checks. Ten new direct tests verify temporary DB startup/closure and failure ordering. Five child tests were deliberately not run, pending task-2 isolation. This is not a full-suite result; the 147-pass result above is the historical pre-integration baseline. No real `.env`, developer storage, new dependency or infrastructure changes.

Approved path simplification, **2026-11-12**, before child isolation: removed alias/realpath and regular-file preflight, while preserving basic path policy, SQLite settings/verification and error cleanup. Four old alias-protection cases were replaced by one lexical-only policy case; the directory-target case now checks the driver's controlled failure. The file-symlink skip was retired, not newly verified. Typecheck/build passed; app/database **113 passed / zero skipped**, selected server checks **37 passed / two POSIX skips**: **150 passed / two skipped / zero failures** in 152 selected cases. These counts and earlier alias guarantees are historical; native POSIX/ARM64 limits are unchanged.

Feature 002 batch 3 task 2, **2026-11-12**: typecheck/build pass; all existing server tests **42 passed / two POSIX skips / zero failures** (44 total), including the five previously excluded child cases. All child environment setups specify temporary absolute database paths; inherited sentinel storage stayed unused and all test storage was removed after child cleanup. Signal-child setup was reviewed but remains skipped on Windows. No application source, `.env`, schema/lifecycle, dependency or infrastructure changes. Full `npm test` and new source/compiled restart/persistence checks have not been run/added in this task.

Feature 002 batch 3 task 3, **2026-11-12**: typecheck/build and full `npm test` pass: **165 passed / two POSIX skips / zero failures** (167 total). Ten new cases verify source/compiled restart with normal public-shutdown calls, unchanged schema/history/probe-user data, reusable HTTP ports, and rejection of missing parents/invalid files/unknown schemas/changed history before binding. Compiled children run with TypeScript execution disabled. All fixtures are temporary; no application source corrections, `.env`, dependency, schema/API or infrastructure changes were needed. Inherited sentinel storage stayed unused; test directories were removed after processes finished. Earlier partial-suite results above are historical.

Feature 002 batch 4 attempt, **2026-11-12**: an isolated clean `npm ci --include=dev --foreground-scripts` failed before typecheck/build/tests/runtime checks. npm synthesized `node-gyp rebuild`; Visual Studio detection failed, with an additional EPERM warning during npm's temporary TypeScript-folder cleanup. The package includes `gypfile: false` and prebuilt binaries, but the generated lock metadata does not retain that flag. Related upstream reports: [npm #3341](https://github.com/npm/cli/issues/3341) and [better-sqlite3 #1516](https://github.com/WiseLibs/better-sqlite3/issues/1516). A separate disposable experiment adding the flag to the lock made clean installation pass, but `npm install --package-lock-only` removed it again. **The user chose to pause without that workaround.** Project package/lock, application code, real `.env` and system tools were left unchanged. Temporary packages/data/cache were removed; only a technical verification script and failure log remain outside the repository. `.env.example` received path guidance; final operating/backup docs are still pending. The 165-pass result above is the prior batch-3 result, not a new clean-install verification.

Authorized localization follow-up: migration 2 adds the four species-name columns without changing migration 1. Typecheck/build/full suite with existing dependencies pass **170 passed / two POSIX skips / zero failures** (172 total). Five new cases cover empty-catalog upgrade preserving history/player rows, populated legacy-catalog rollback, required Unicode names and repeatable display names. Existing migration/default/constraint/lifecycle checks now account for both versions. All databases were disposable; no developer storage was opened, no new dependencies or API contracts were added. This is not a clean-install result and does not resume the paused batch 4.

Feature 002 batch 4 completed, **2026-11-12, Windows x64, Node 24.19.0 / npm 12.2.2**. This supersedes the historical paused-install status above. The user approved npm 12 plus the explicit driver-script deny; global npm and dependency versions are unchanged. Lock regeneration retained the policy and dependency entries; no manual `gypfile` field was added. Clean full install (81 packages), typecheck/build and full suite **170 passed / two POSIX skips / zero failures** passed. Separate runtime-only install (67 packages) loaded SQLite **3.54.1**, started without source/compiler/types/auth secrets, ignored a poison `.env`, served health/404 and preserved schema/history/probe rows after restart. Direct exported shutdown also passed. Both installs reported zero vulnerabilities and no native-build/EPERM warnings at check time, not a permanent security guarantee.

The actual development command loaded a generated `.env`, respected process overrides, worked without `.env`, and restarted after a source edit and exact restoration while preserving database contents. Source/compiled path parity and both migration versions/name columns were checked. Workspace code/tests/config/lock/real `.env` fingerprints stayed unchanged throughout verification. All owned child trees stopped, ports closed and temporary package/database/cache directories were removed. Technical verifier/reports remain outside the repository.

Not verified: Linux ARM64 execution/build, real POSIX signals, actual power-loss behavior, a real-data backup/restore drill, real HTTPS/reverse-proxy behavior or Google authentication. Normal code-driven shutdown on Windows is verified, not OS-delivered POSIX shutdown. TypeScript 7 uses a native platform compiler; its Linux ARM64 package exists, but has not been executed here. Install build dependencies for the build host and runtime dependencies for the runtime host. Missing native prebuilds need a separate reviewed solution under this deny policy. No production infrastructure was created.

Feature specifications and results are in [`../specs/001-backend-foundation/`](../specs/001-backend-foundation/) and [`../specs/002-database-foundation/`](../specs/002-database-foundation/). [`../database.md`](../database.md) documents the implemented schema and still-pending game rules. Authentication, gameplay and production infrastructure require separate approved scope.
