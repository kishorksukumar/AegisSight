# AegisSight v0.8.0

> Secure, self-hosted offsite backup management platform with real-time agent monitoring.

---

## What's New in v0.8

- 🔔 **Dedicated Notifications Panel & Event Controls** — New `/notifications` console for SMTP Email & Telegram Bot alerts with individual toggles for downtime/recovery, backup failures, backup successes, backup starts, destination connectivity, and CPU/RAM thresholds, plus an alert delivery audit log.
- 🩺 **Proactive Destination Health Monitoring** — Periodic background connectivity checks across S3/MinIO, FTP, SFTP, and SCP destinations with live health status badges in the UI and state-transition alerts (once on failure, once on recovery).
- 🛠️ **Downtime Recovery & Telegram HTML Safety** — Automatic back-online alerts showing outage duration alongside HTML-escaped Telegram payloads safe for underscores, file paths, and error logs.

## What's New in v0.7

- 🔒 **End-to-End Secret & Transport Hardening** — AES-256-GCM encryption for SMTP/Telegram credentials and MySQL/PostgreSQL job passwords, SSRF validation for custom S3 endpoints, strict CORS/session checks, `MYSQL_PWD` credential isolation, and `0` npm audit vulnerabilities across backend, frontend, and agent.
- 📱 **Modern Material 3 + Glassmorphism & Full Mobile UI** — Responsive slide-out navigation drawer, quick Light/Dark/System theme switcher, compact frosted-glass cards, MUI v9 grid layout, and dedicated mobile card views for every fleet, history, event, destination, user, and snapshot table.
- 🧪 **Automated Security Tests & Hardened Containers** — Node test suites for backend API/WebSocket security and agent backup validation (`npm test`), `node:22-alpine` + `nginx:stable-alpine` containers, non-root backend user, and zero-error ESLint/Vite CI verification.

## What's New in v0.6

- 📈 **Uptime & Liveness Timeline** — A 24-hour interactive heartbeat timeline grid showing hourly status samples and dynamic tooltips on the Dashboard and Agent Details views.
- 🏷️ **Server Renaming** — Assign custom friendly names (e.g. `Primary DB Instance`) directly from the dashboard and agents overview.
- 📋 **System Outage Events Log** — Dedicated sidebar section mapping server outages, downtime start/end timestamps, resolution status, and precise downtime durations.
- 🔔 **SMTP & Telegram Alerts** — Centralized notification dispatcher alert triggers for backup starts/failures, CPU/RAM thresholds, and offline timeouts.
- 📅 **Agent Job Scheduler** — Plan backup jobs for a specific agent directly from its Details page.

## What's New in v0.5

- 🔐 **Production Security Hardening** — Complete auth overhaul: httpOnly cookie sessions, RBAC, 24h session expiry, PBKDF2-600k password hashing with timing-safe comparison.
- 🛡️ **Comprehensive RBAC** — `requireAdmin` middleware enforced on all 12 sensitive API endpoints. Scoped agent auth prevents privilege escalation.
- 🔒 **AES-256-GCM Encryption** — Versioned payloads with auth tag verification for all stored credentials. Secrets redacted in API responses.
- 🚦 **Rate Limiting** — Tiered protection: login (10/15min), general (150/min), strict (20/min) per IP.
- 🌐 **Security Headers** — HSTS, CSP, X-Frame-Options, X-Content-Type-Options via Nginx + Helmet.
- 🐳 **Hardened Docker** — Non-root container (`USER node`), `.dockerignore` files prevent secret leaks in images.
- 📝 **Audit Logging** — Structured HTTP request logging via `morgan`.
- 🔄 **Automated Remote Restore** — Stream `.tar.gz` archives from S3/FTP/SFTP directly to agents with provenance-checked status updates.
- ⚙️ **In-Dashboard Updates** — One-click pull, rebuild, and rollback with automatic DB snapshots.
- 📊 **Real-time Monitoring** — Per-agent CPU, RAM, Uptime telemetry via WebSocket.

---

## Quick Start (Docker — Recommended)

### Prerequisites
- Docker + Docker Compose v2
- A Linux VPS or server (for production SSL)

### 1. Clone the repo
```bash
git clone https://github.com/yourusername/AegisSight.git
cd AegisSight
```

### 2. Run the installer
```bash
chmod +x install.sh
./install.sh
```

The installer will prompt you for:
- **Admin username & password** — your initial dashboard login
- **Domain** — the public domain you'll host AegisSight on (e.g. `aegis.company.com`)
- **Let's Encrypt email** — for SSL cert expiry notices

It writes a `.env` file, then runs `docker compose up -d --build`.

### 3. Access the dashboard
```
http://your-domain.com
```
Login with the credentials you set during installation.

### 4. Enable SSL
1. Make sure your domain's DNS A record points to this server's IP.
2. In the dashboard → **Settings** → enter your domain → click **Enable SSL (Let's Encrypt)**.
3. AegisSight will run Certbot, obtain a certificate, and reload Nginx automatically. Your site is now HTTPS.

---

## Installing Agents on Servers

Once the master app is running, go to **Agents** → **Add New Server** and generate a secure enrollment token. 
Copy the multi-line install command provided by the dashboard:

```bash
export AGENT_ID=your-agent-id
export AGENT_TOKEN=your-secure-token
curl -fsSL https://your-domain.com/api/install.sh | bash
```

This installs the lightweight AegisSight agent on your Linux server. The agent will:
- Register itself with the dashboard automatically
- Report CPU load, RAM usage, and uptime every 10 seconds
- Execute scheduled backup jobs and stream progress to the dashboard

---

## Local Development

### Backend
```bash
cd master-app/backend
npm install
node server.js
```

### Frontend
```bash
cd master-app/frontend
npm install
npm run dev
```

Dashboard available at `http://localhost:5173` — backend API at `http://localhost:4000`.

---

## Architecture

```
┌──────────────────────────────────────────┐
│            Self-Hosted Server            │
│                                          │
│  ┌─────────┐   ┌──────────┐             │
│  │  Nginx  │──▶│ Frontend │ (React SPA) │
│  │(port 80/│   └──────────┘             │
│  │   443)  │──▶ /api ──▶ ┌──────────┐  │
│  └─────────┘             │ Backend  │  │
│       ▲                  │ Node.js  │  │
│       │                  └────┬─────┘  │
│  ┌────────┐                   │        │
│  │Certbot │            ┌──────▼──────┐ │
│  │(SSL)   │            │  SQLite DB  │ │
│  └────────┘            └─────────────┘ │
└──────────────────────────────────────────┘
           ▲ WebSocket
    ┌──────┴──────┐
    │ Linux Agent │ (on each server)
    └─────────────┘
```

---

## Environment Variables

| Variable            | Description                                     | Default          |
|---------------------|-------------------------------------------------|------------------|
| `ADMIN_USERNAME`    | Initial admin username (first boot only)        | `admin`          |
| `ADMIN_PASSWORD`    | Initial admin password (first boot only)        | *(randomly generated)* |
| `DOMAIN`            | Public domain for Nginx and Let's Encrypt       | `localhost`      |
| `LETSENCRYPT_EMAIL` | Email for SSL cert registration                 | —                |
| `PORT`              | Backend API port                                | `4000`           |
| `ENCRYPTION_KEY`    | AES-256 key for credential storage (auto-gen)  | *(auto)*         |

---

## License
MIT
