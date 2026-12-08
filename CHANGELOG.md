# Changelog

## [0.8.1] - 2026-12-08

### Fixed
- **Settings Page Blank Screen Crash**: Restored missing `Divider` import in `master-app/frontend/src/Settings.jsx` (which caused a runtime `ReferenceError` on the Settings route) and added null-safe handling on snapshot commit slices plus `flexShrink: 0` formatting on the Notification Panel shortcut button.
- **In-App Update & WAL-Safe Rollback**: Updated `GET /api/update/status` to use SemVer ordering (`compareSemver`), detect host vs hardened-container update capabilities (`canSelfUpdate`), and supply a one-click copyable `./update.sh --version ...` host command when Docker socket updates are disabled. Updated `POST /api/update/rollback` to checkpoint/close SQLite cleanly, remove `-wal`/`-shm` sidecars before restoring snapshots, and exit cleanly so Docker (`restart: always`) reloads the restored DB reliably; updated `POST /api/update/apply` (when host-enabled) to preserve custom SSL Nginx configs across updates.
- **Cross-Browser Timestamp Parsing**: Added `parseUtcDate()` helper in `Notifications.jsx` and `Destinations.jsx` so SQLite UTC timestamps (`YYYY-MM-DD HH:MM:SS`) parse safely across Safari/WebKit and Chromium without throwing `RangeError: Invalid time value`.

### Added
- **JSX Component Import Lint Guard**: Added `master-app/frontend/check-jsx.mjs` to `npm run lint` to verify every JSX component tag is explicitly imported or declared across all `.jsx` modules during CI.
- **Snapshot Rollback Regression Test**: Added an end-to-end test verifying `GET /api/update/status` capability reporting and full WAL-safe database snapshot + rollback state restoration across backend restarts.

## [0.8.0] - 2026-12-08

### Added
- **Dedicated Notifications Panel**: Added a dedicated `/notifications` page (`Notifications.jsx`) accessible from the main navigation sidebar (with a quick link card in `Settings.jsx`), centralizing SMTP Email & Telegram Bot settings, per-event notification triggers, destination health check intervals, CPU/RAM thresholds, and an audit log of recent alert deliveries (`GET /api/notifications/logs`, `DELETE /api/notifications/logs`).
- **Event-Type Notification Toggles**: Added granular toggles for **Server Downtime & Recovery** (`notify_on_downtime`), **Backup Failures** (`notify_on_backup_failed`), **Successful Backups** (`notify_on_backup_success`), **Backup Job Started** (`notify_on_backup_started`, default off to minimize noise), **Destination Connection Health** (`notify_on_destination_error`), and **CPU & RAM Thresholds** (`notify_on_telemetry`).
- **Downtime Recovery Alerts**: Agents transitioning back from `offline` to `online` after a recorded outage now trigger an `"Agent Server Recovered"` notification with exact downtime duration.
- **Background Destination Health Monitoring**: Added real network probes across **S3/MinIO** (`HeadBucketCommand`), **FTP** (`basic-ftp`), and **SFTP/SCP** (`ssh2-sftp-client` with SHA256 host key verification + SSRF guard) on both `POST /api/destinations/verify` and a configurable background monitor (`destination_check_interval_minutes`, default 10 min) + `POST /api/destinations/check-health`, surfacing live `HEALTHY` / `UNREACHABLE` / `UNCHECKED` badges on the **Destinations** view and firing state-transition alerts on failure and recovery.

### Fixed
- **Telegram Alert Formatting**: Switched Telegram dispatch in `notification-util.js` from legacy `Markdown` to HTML (`parse_mode: 'HTML'`) with `<`, `>`, `&` escaping so underscores (e.g. `agent_4988`), paths, and error logs never break Telegram message parsing.

### Testing
- **End-to-End Notification & Health Tests**: Extended `master-app/backend/test/security.test.js` with mock SMTP and FTP servers verifying event gating, downtime/recovery emails, destination failure -> recovery transitions without alert spam, `notification_logs` audit persistence, RBAC enforcement, and Telegram HTML escaping.

## [0.7.3] - 2026-12-04

### Added
- **Storage Destination Editing**: Added `PUT /api/destinations/:id` backend endpoint with encrypted credential preservation (keeping stored secrets when `'********'` or blank is submitted on unchanged types), SSRF validation, active backup agent job reload (`agent:reload_jobs`), and secret retention support in `POST /api/destinations/verify`.
- **Edit Action in Storage Destinations UI**: Added Edit actions (`EditIcon`) across both desktop table rows and mobile destination cards in `Destinations.jsx`, pre-filling existing destination details, allowing Name-only updates without forced re-verification, and prompting connection verification whenever connection parameters change.

### Changed
- **Storage Destinations Column Order**: Reordered the desktop Storage Destinations table to display **Name** first (`Name` → `Type` → `ID` → `Actions`), promoted `Name` to a semantic row header (`scope="row"`), added keyboard-scrollable region attributes, and displayed destination names in delete confirmation dialogs.

### Testing
- **Destination Edit & RBAC Tests**: Extended `master-app/backend/test/security.test.js` to verify `PUT /api/destinations/:id`, secret preservation across edits, SSRF blocking on update, missing ID (`404`), viewer RBAC (`403`), and `verify` by existing destination ID.

## [0.7.2] - 2026-12-04

### Fixed
- **Downtime False-Positive Prevention**: Added a configurable `25s` disconnect grace period (`OFFLINE_GRACE_MS`), active Socket.IO room checks for overlapping connections, `45s` stale heartbeat cutoff, and tuned Socket.IO keepalive pings (`pingInterval: 20000`, `pingTimeout: 20000`) so transient `1s–9s` Cloudflare / NAT / WebSocket reconnects no longer log spurious downtime incidents or offline email alerts.
- **Nginx WebSocket Timeout Hardening**: Added explicit `proxy_read_timeout 3600s`, `proxy_send_timeout 3600s`, and `proxy_buffering off` across `/socket.io/` location blocks in `nginx/nginx.conf`, `nginx/nginx-no-ssl.conf`, and `nginx/conf.d/default.conf` to prevent Nginx's default 60s timeout from dropping idle agent sockets.
- **Seamless SSL-Preserving Updates**: Updated `update.sh` to automatically preserve custom SSL Nginx configs across `git checkout` / `git pull` and re-apply the active domain onto updated Nginx templates, and ignored `certbot/` in `.gitignore`.

### Testing
- **Downtime Grace Regression Tests**: Added integration test coverage verifying overlapping socket disconnects and brief reconnects within the grace window produce zero downtime events, while sustained outages record and resolve single incidents accurately.

## [0.7.1] - 2026-12-04

### Fixed
- **CI Test Runner Glob for Node 22**: Updated `test` scripts in `master-app/backend/package.json` and `agent-app/package.json` from `node --test test/` to `node --test test/*.test.js` so `npm test` discovers and executes test files cleanly on Node.js 22 GitHub Actions runners as well as Node.js 20.
- **Version Alignment**: Bumped application version metadata to `v0.7.1`.

## [0.7.0] - 2026-12-04

### Security & Hardening
- **0 Vulnerabilities Across All Packages**: Updated dependencies and lockfiles in `master-app/backend`, `master-app/frontend`, and `agent-app` (upgrading `nodemailer`, `compression`, `axios`, `basic-ftp`, `react-router`, `vite`, and applying npm overrides for `fast-xml-parser` and `ws`; removed unused `archiver`).
- **Encrypted Alert & Database Job Secrets**: Encrypted `notification_smtp_pass`, `notification_telegram_bot_token`, and MySQL/PostgreSQL job passwords at rest with AES-256-GCM while maintaining backward compatibility for legacy rows, redacting secret values in dashboard API responses, and resolving masked `********` values safely on test/update/restore actions.
- **SSRF & Privilege Escalation Controls**: Added `requireAdmin` and `strictLimiter` across all sensitive endpoints (`/api/users`, `/api/settings`, `/api/settings/notifications/*`, `/api/update/status`, `/api/update/backups`, `/api/agents/:id/rename`, `/api/jobs`, `/api/destinations`), enforced single-row HMAC-SHA256 agent token lookup, blocked horizontal agent cross-reads, and validated custom S3 endpoints against cloud metadata / link-local IP SSRF.
- **Database, MySQL & Agent Execution Hardening**: Passed MySQL credentials via `MYSQL_PWD` environment variable instead of CLI flags, validated DB hosts/ports/users/databases and cron expressions, synchronized backup/restore child process streams with `spawn` error handling, added `--no-same-owner --no-same-permissions` on tar extraction, fixed S3 archive deletion key prefix (`backups/${archive}`), and enforced cross-job/agent ownership checks on WebSocket `agent:job_status` and `agent:restore_status`.
- **Container, Proxy & Script Hardening**: Upgraded Dockerfiles to `node:22-alpine` and `nginx:stable-alpine`, removed `docker.sock` mount from `docker-compose.yml`, restored non-root `USER node` execution on backend, hardened Nginx CSP (removing `'unsafe-eval'`) and TLS ciphers, used safe `db.backup()` snapshots with `0600` file permissions, and restricted `.env` permissions in `install.sh` and `update.sh`.

### UI / UX — Modern Material 3 + Glassmorphism & Mobile Responsiveness
- **Responsive Navigation Shell**: Replaced the fixed sidebar drawer with a temporary slide-out mobile drawer on `<900px` screens, compact desktop navigation rail, one-tap Light/Dark toggle in the top bar, `Light / Dark / System` theme menu, and `/api/me` session verification.
- **Material 3 + Glassmorphism Surface Refresh**: Redesigned theme surfaces (`ThemeContext.jsx`, `Login.jsx`, and all views) with translucent backdrop-blur glass cards, subtle specular hairline borders, crisp tabular density, compact KPI cards, and password visibility toggle on login.
- **Mobile Card Layouts & MUI v9 Grid Fixes**: Migrated `<Grid item>` legacy props to MUI v9 `size={{ ... }}` grids and added responsive mobile card views (`useMediaQuery`) across `Dashboard`, `Agents`, `AgentDetails`, `Events`, `Destinations`, `Users`, and `Settings` for zero horizontal overflow on mobile viewports.

### Testing & CI
- **Automated Security & Unit Test Suites**: Added `master-app/backend/test/security.test.js` and `agent-app/test/backup.test.js` (`npm test` using `node --test`).
- **ESLint Clean Build & CI Pipeline**: Resolved all 66 ESLint issues (`0` errors, `0` warnings) in `master-app/frontend`, added a `test-and-audit` CI job in `.github/workflows/release.yml`, and fixed the backend Docker build context in the release workflow.

## [0.6.0] - 2026-07-07

### Added
- **Alert Notifications**: Built a centralized notification dispatcher supporting **SMTP Email** (via `nodemailer`) and **Telegram Bot API** channels.
- **Alert Toggles & Thresholds**: Configurable triggers for backup starts/failures, CPU load spikes, RAM usage limit checks, and offline timeout events. Added a dedicated configuration card inside Settings.
- **Liveness Availability Timeline**: Added a 24-hour visual heartbeat grid representing hourly status samples with interactive hover tooltips.
- **Server Rename Feature**: Assign custom display names directly from the main Dashboard table and Agents view.
- **Dedicated Events Log**: Added an "Events" sidebar menu path linked to a full-screen outage log detailing downtime start/end times and precise downtime durations.
- **Details Page Scheduler**: Schedule backup cron jobs for a specific agent directly from its Details card.

### Fixed
- **Docker Caching**: Replaced named compose volumes with direct host-mapped directories for Vite build files, resolving caching issues.
- **Uptime Monitor**: Restored the dashboard uptime column by fetching agent telemetry uptime in `/api/agents`.
- **Detail Screen Render**: Fixed a blank detail screen error by importing `IconButton` in `AgentDetails.jsx`.
- **Unblocked Enrolled Agents List**: Restored Agents page table listing even if no storage destinations are configured.

## [0.5.0] - 2026-04-26

### Security — Major Hardening Release
- **Critical**: Replaced in-memory token-based authentication with persistent SQLite-backed sessions using `httpOnly` / `SameSite=strict` cookies. Tokens are no longer stored in `localStorage`.
- **Critical**: Fixed `Settings.jsx` streaming endpoints (SSL, Update, Rollback) that were broken by the auth migration — they still referenced the removed `localStorage.getItem('aegissight_token')` pattern, causing all three admin operations to fail with 401.
- **High**: Implemented Role-Based Access Control (RBAC) with `requireAdmin` middleware enforced on all 12 state-mutating and administrative API endpoints.
- **High**: Added `credentials: true` to Socket.IO CORS config, fixing dashboard WebSocket connections that were silently failing after the cookie auth migration.
- **High**: Added 24-hour session expiry with database-level enforcement (`created_at > datetime('now', '-24 hours')`) and automatic cleanup of expired sessions on server startup.
- **High**: Session invalidation on password reset — changing a user's password now deletes all their existing sessions.
- **High**: Enabled `PRAGMA foreign_keys = ON` in SQLite so `ON DELETE CASCADE` on the sessions table actually works.
- **Medium**: Added `requireAdmin` to `POST /api/settings/domain`, `POST /api/settings/email`, and `POST /api/update/snapshot` which were previously unprotected.
- **Medium**: Domain-restricted CORS policy using dynamic database configuration instead of permissive `*`.
- **Medium**: Added tiered rate limiting — login (10 req/15min), general API (150 req/min), strict (20 req/min) for state-mutating endpoints.
- **Medium**: Secret redaction in `GET /api/destinations` — `secretAccessKey` and `password` fields are now masked before being sent to the frontend.
- **Medium**: Added comprehensive security headers (HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy) to both Nginx configurations.
- **Low**: Request body size limit set to `100kb` to prevent payload abuse.
- **Low**: Added `credentials: 'include'` to `Login.jsx` fetch call for dev-mode compatibility.

### Bug Fixes (Post-Audit Functional Review)
- **Critical**: Fixed a server crash in `verifyPassword` where a missing or `null` password field during login threw a `TypeError`.
- **High**: Added `credentials: true` to the Express CORS configuration so browsers correctly store `Set-Cookie` headers in cross-origin environments.
- **High**: Fixed agent WebSocket disconnection tracking. Agents are now correctly marked as `offline` in the database when they disconnect.
- **High**: Added missing `requireAdmin` and rate-limiting middlewares to `PUT /api/agents/:id/restore` to prevent unauthorized dashboard users from triggering remote archive extractions.
- **High**: Added missing `requireAdmin` and rate-limiting middlewares to `POST /api/destinations/verify` to prevent SSRF abuse.
- **Medium**: Fixed a data leak in `GET /api/agents/:id` where the agent's internal PBKDF2 `token_hash` was inadvertently exposed via a `SELECT *` query.

### Infrastructure
- **Backend Dockerfile** now runs as non-root `node` user with proper `chown` for the data directory.
- **`.dockerignore`** files added to backend, frontend, and project root — prevents `.env`, `*.sqlite`, and `data/` from leaking into Docker images.
- **Structured audit logging** via `morgan('combined')` middleware for HTTP request tracking.

### Housekeeping
- Unified version string to `v0.5.0` across all 7 locations (package.json ×2, database.js, App.jsx, install.sh, server.js install script).
- 0 dependency vulnerabilities across all 3 packages (backend, agent, frontend).

## [0.4.7] - 2026-04-24

### Bug Fixes
- **High**: Fixed database backups path to be stored within the persistent `/app/data/backups` Docker volume mount, ensuring backup snapshots survive container recreation.
- **High**: Fixed overly strict HTTPS requirement in the frontend's agent install command generator, allowing bootstrap and local installs to correctly use `http://` when applicable.
- **Low**: Updated the baseline seeded `app_version` in the database to reflect `0.4.7` for fresh installs.


## [0.4.6] - 2026-04-24

### Bug Fixes & Optimizations
- **High**: Fixed SQLite database path in `database.js` and `server.js` to correctly target the `/app/data` volume mount (`data/aegissight.sqlite`) ensuring data persistence across Docker container recreations.
- **High**: Replaced hardcoded `http://localhost:4000/api` with relative `/api` paths in frontend React components (`Settings.jsx`, `Users.jsx`, `Destinations.jsx`) to fix API routing in production environments.
- **Moderate**: Optimized agent bundle authorization (`verifyToken`) by appending `?agent_id=$AGENT_ID` to download requests in the `install.sh` script, avoiding full-table scans of the `agents` table.


## [0.4.5] - 2026-04-24

### Security
- **Medium**: Resolved `fast-xml-parser` advisory originating from `@aws-sdk/client-s3` transitive dependencies in both `master-app/backend` and `agent-app` by using npm overrides to enforce `fast-xml-parser@^5.7.0`. The entire project now reports 0 vulnerabilities in `npm audit`.

## [0.4.4] - 2026-04-24

### Security & Bug Fixes
- **High**: Fixed a regression in password migration where legacy `salt:hash` passwords (1000 iterations) were incorrectly verified with 600,000 iterations, locking out pre-migration users.
- **High**: Fixed a crash on fresh installations caused by a missing `crypto` import in `database.js` during initial admin account generation.
- **Medium**: Fixed restore status forgeability by tracking active restores securely on the backend instead of passing `trigger_socket_id` to the agent. This ensures agents can only report restore statuses for their own assigned restore jobs.

## [0.4.3] - 2026-04-23

### Security
- **Critical**: Hardened `verifyToken` middleware to prevent agent privilege escalation. Agents are now restricted to their own data and read-only access to assigned jobs.
- **High**: Fixed authentication inconsistency in `install.sh`. Agents can now securely download script bundles using their `AGENT_TOKEN`.
- **High**: Future-proofed password hashing by storing iteration counts in the hash string. Added backward compatibility for legacy hashes.
- **Medium**: Added provenance checking to WebSocket `agent:restore_status` updates to prevent status spoofing from dashboard sessions.
- **Medium**: Centralized authentication logic into `auth-util.js` for consistency and better auditability.
- **Low**: Fixed `moderate` severity vulnerability in `agent-app` dependencies.

## [0.4.2] - 2026-04-19

### Security
- **High**: Replaced remaining `execSync` shell-string calls in `/api/update/apply` (`git pull`, `docker compose up`) and `getCurrentGitCommit()` with `spawnSync` argument arrays — all `execSync` usage is now fully eliminated from the codebase.
- **Medium**: Scoped WebSocket `dashboard:restore_status` broadcasts to only the specific dashboard session that triggered the restore, instead of broadcasting to all connected clients. Uses `x-socket-id` request header passed from the frontend.

## [0.4.1] - 2026-04-19

### Security
- **Critical**: Fixed fatal syntax error (dangling `}`) in `agent-app/backup.js` that caused the agent to crash on startup.
- **Critical**: Replaced all remaining `execSync` shell-string calls (nginx reload, docker restart) with `spawnSync` argument arrays to eliminate shell injection vectors.
- **High**: Removed `/api/agent-bundle.js` and `/api/backup-bundle.js` from the public `openPaths` list — agent bundles now require a valid `AGENT_TOKEN`.
- **High**: Fixed Host Header injection in the dynamic `install.sh` generator — URLs now use the trusted domain stored in the database rather than `req.headers.host`.
- **High**: Added input validation for `POST /api/users` and `PUT /api/users/:id/reset` — username must be 3-32 alphanumeric chars, password minimum 8 characters.
- **High**: Sanitized raw AWS SDK error messages from `POST /api/destinations/verify` — now returns a generic error message; details are logged server-side only.
- **Medium**: Added regex validation for Agent IDs on `POST /api/agents`.
- **Medium**: `decrypt()` fallback now returns `null` instead of raw plaintext for unrecognized input formats.
- **Medium**: Added `express-rate-limit` — login endpoint is now limited to 10 attempts per 15 minutes per IP.
- **Low**: Added `helmet` for standard HTTP security headers (CSP, X-Frame-Options, etc.).
- **Low**: Added mandatory startup validation for `AGENT_TOKEN` in `agent.js` — exits with a clear error instead of failing silently.

## [0.4.0] - 2026-04-19

### Added
- **Automated Remote Restore**: A completely new architecture allowing agents to natively stream and unpack `.tar.gz` archives securely from S3/FTP directly into their local filesystem.
- **Zero-Disk Extract**: Restores stream seamlessly into the `tar` pipe over memory, entirely bypassing the need for temporary storage bloat on the Agent host.
- **Granular Path Recovery**: Restore Modal includes specific input rules for defining isolated extraction targets alongside dedicated, customizable Restore Directory injections instead of defaulting exclusively to live root locations.
- **Live WebSocket Progress Tracking**: Agents actively broadcast reverse-transfer telemetry to the master server enabling dedicated Dashboard tracking for active restoration sequences.

## [0.3.0] - 2026-04-19

### Added
- **Per-Agent Enrollment & Tokens**: Agents now securely authenticate using explicitly generated API tokens (`AGENT_TOKEN`) before broadcasting presence or requesting backup instructions. Agent tokens are hashed and stored centrally.
- **RCE Safeguard**: The `backup.js` archiver implements argument-isolated parameter validation preventing dynamic code injection via malformed directory structures during TAR operations. Setting operations such as Certbot provisioning execute via hardened `spawnSync` sequences.
- **Authenticated Encryption**: S3 API keys and related credentials encrypt natively to `AES-256-GCM` featuring embedded ciphertext versioning and Authentication tagging (`gcm:<iv>:<tag>:<encrypted>`).
- **Timing Safe Authentication**: Enhanced master database sessions incorporating strict 24-hour expiration schedules on Maps, with hardened password comparisons mitigating timing exposure alongside increased PBKDF2 iterations (`600,000`).

### Changed
- Dashboard UI securely triggers via `Same-Origin` protocols natively defaulting to routing internal websockets alongside Relative API URLs.
- Setup parameters default initial `ADMIN_PASSWORD` requirements to dynamically generated secrets.
- Overhauled `install.sh` mechanics: installers extract setup profiles strictly from predefined localized bash `.env` parameters to mitigate script-history token exposure. 
