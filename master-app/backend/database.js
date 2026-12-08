const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { hashPassword } = require('./auth-util');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
} else {
  try { fs.chmodSync(dataDir, 0o700); } catch (_) {}
}
const dbPath = path.join(dataDir, 'aegissight.sqlite');
const db = new Database(dbPath); // Removed verbose for cleaner startup logs
try { fs.chmodSync(dbPath, 0o600); } catch (_) {}
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 10000');
db.pragma('synchronous = NORMAL');
db.pragma('temp_store = MEMORY');
db.pragma('cache_size = -64000');

// Clean up expired sessions on startup
try { db.prepare("DELETE FROM sessions WHERE created_at < datetime('now', '-24 hours')").run(); } catch(e) {}

// Initialize database schema
db.exec(`
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    hostname TEXT,
    ip_address TEXT,
    platform TEXT,
    status TEXT DEFAULT 'offline',
    token_hash TEXT,
    last_seen DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS destinations (
    id TEXT PRIMARY KEY,
    name TEXT,
    type TEXT, -- 's3', 'ftp', 'sftp', 'scp'
    config TEXT -- JSON encoded credentials/host
  );

  CREATE TABLE IF NOT EXISTS backup_jobs (
    id TEXT PRIMARY KEY,
    agent_id TEXT,
    name TEXT,
    source_paths TEXT, -- JSON encoded array of file/folder paths
    s3_bucket TEXT,
    s3_region TEXT,
    cron_schedule TEXT,
    is_active INTEGER DEFAULT 1,
    retention_days INTEGER DEFAULT 0,
    FOREIGN KEY(agent_id) REFERENCES agents(id)
  );

  CREATE TABLE IF NOT EXISTS backup_history (
    id TEXT PRIMARY KEY,
    job_id TEXT,
    status TEXT, -- 'running', 'success', 'failed'
    progress INTEGER DEFAULT 0,
    start_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    end_time DATETIME,
    file_size INTEGER,
    logs TEXT,
    archive_name TEXT,
    FOREIGN KEY(job_id) REFERENCES backup_jobs(id)
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE,
    password_hash TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    role TEXT DEFAULT 'admin'
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`);

// Run migrations for existing databases
try {
  db.prepare('ALTER TABLE backup_history ADD COLUMN archive_name TEXT').run();
} catch (e) {}

try {
  db.prepare("ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'admin'").run();
} catch (e) {}

try {
  db.prepare("ALTER TABLE backup_jobs ADD COLUMN retention_days INTEGER DEFAULT 0").run();
} catch (e) {}

const APP_VERSION = require('./package.json').version || '0.8.0';

// Seed default settings
const settingsDefaults = {
  domain: process.env.DOMAIN || 'localhost',
  ssl_enabled: 'false',
  app_version: APP_VERSION,
  letsencrypt_email: process.env.LETSENCRYPT_EMAIL || '',
  notify_on_downtime: 'true',
  notify_on_backup_failed: 'true',
  notify_on_backup_success: 'true',
  notify_on_backup_started: 'false',
  notify_on_destination_error: 'true',
  notify_on_telemetry: 'true',
  destination_check_interval_minutes: '10',
};
const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [key, value] of Object.entries(settingsDefaults)) {
  insertSetting.run(key, value);
}
db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app_version', ?)").run(APP_VERSION);

try { db.exec(`ALTER TABLE backup_jobs ADD COLUMN destination_id TEXT REFERENCES destinations(id);`); } catch(e) {}
try { db.exec(`ALTER TABLE backup_jobs ADD COLUMN backup_type TEXT DEFAULT 'full';`); } catch(e) {}
try { db.exec(`ALTER TABLE backup_jobs ADD COLUMN exclude_paths TEXT;`); } catch(e) {}
try { db.exec(`ALTER TABLE agents ADD COLUMN cpu_load TEXT;`); } catch(e) {}
try { db.exec(`ALTER TABLE agents ADD COLUMN ram_usage TEXT;`); } catch(e) {}
try { db.exec(`ALTER TABLE agents ADD COLUMN uptime INTEGER;`); } catch(e) {}
try { db.exec(`ALTER TABLE agents ADD COLUMN token_hash TEXT;`); } catch(e) {}
try { db.exec(`ALTER TABLE agents ADD COLUMN name TEXT;`); } catch(e) {}

// Create agent status history table for liveness timeline
db.exec(`
  CREATE TABLE IF NOT EXISTS agent_status_history (
    agent_id TEXT,
    hour_bucket TEXT,
    status TEXT,
    PRIMARY KEY (agent_id, hour_bucket)
  );
`);

// Create table for logging server downtime events
db.exec(`
  CREATE TABLE IF NOT EXISTS agent_downtime_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id TEXT,
    start_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    end_time DATETIME
  );
`);

try { db.exec(`ALTER TABLE destinations ADD COLUMN health_status TEXT DEFAULT 'unknown';`); } catch(e) {}
try { db.exec(`ALTER TABLE destinations ADD COLUMN health_error TEXT DEFAULT '';`); } catch(e) {}
try { db.exec(`ALTER TABLE destinations ADD COLUMN last_health_check DATETIME;`); } catch(e) {}

// Create notification delivery log table
db.exec(`
  CREATE TABLE IF NOT EXISTS notification_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT,
    channel TEXT,
    status TEXT,
    subject TEXT,
    message TEXT,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Create indexes for query speed optimization
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_backup_jobs_agent_id ON backup_jobs(agent_id);
  CREATE INDEX IF NOT EXISTS idx_backup_history_job_id ON backup_history(job_id);
  CREATE INDEX IF NOT EXISTS idx_backup_history_start_time ON backup_history(start_time);
  CREATE INDEX IF NOT EXISTS idx_agent_downtime_events_agent_id ON agent_downtime_events(agent_id);
  CREATE INDEX IF NOT EXISTS idx_agents_status_last_seen ON agents(status, last_seen);
  CREATE INDEX IF NOT EXISTS idx_notification_logs_created_at ON notification_logs(created_at DESC);
`);

// Password hashing consolidated in auth-util.js

const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
if (userCount === 0) {
  const seedUsername = process.env.ADMIN_USERNAME || 'admin';
  const seedPassword = process.env.ADMIN_PASSWORD || crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)')
    .run(`user_${crypto.randomUUID()}`, seedUsername, hashPassword(seedPassword), 'admin');
  console.log(`=============================================================`);
  console.log(`✓ Created initial admin user: ${seedUsername}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log(`✓ Generated initial password: ${seedPassword}`);
    console.log(`⚠️ Please write this down. It will not be shown again.`);
  } else {
    console.log(`✓ Admin password initialized from environment configuration.`);
  }
  console.log(`=============================================================`);
}

module.exports = db;
