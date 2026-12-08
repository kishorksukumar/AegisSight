const express = require('express');
const cors = require('cors');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { spawnSync } = require('child_process');
const { Server } = require('socket.io');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const cookie = require('cookie');
const morgan = require('morgan');
const compression = require('compression');
const { S3Client, HeadBucketCommand } = require('@aws-sdk/client-s3');
const ftp = require('basic-ftp');
const SftpClient = require('ssh2-sftp-client');

const db = require('./database');
const { encrypt, decrypt, decryptOrLegacy, isEncryptedPayload } = require('./crypto-util');
const {
  hashPassword,
  verifyPassword,
  needsRehash,
  hashAgentToken,
  verifyAgentToken,
} = require('./auth-util');
const {
  sendNotification,
  checkTelemetryAlerts,
  testSmtpSettings,
  testTelegramSettings,
} = require('./notification-util');

const app = express();
// Trust Nginx on loopback and private Docker bridge subnets for accurate client IP rate-limiting/logging
app.set('trust proxy', 'loopback, linklocal, uniquelocal');
app.use(compression());
app.use(helmet());
app.use(cookieParser());
app.use(morgan('combined'));

const activeRestores = new Map();
const REPO_OWNER = 'kishorksukumar';
const REPO_NAME = 'AegisSight';
const BACKUPS_DIR = path.join(__dirname, 'data', 'backups');
const DB_PATH = path.join(__dirname, 'data', 'aegissight.sqlite');
const ALLOWED_DEST_TYPES = new Set(['s3', 'ftp', 'sftp', 'scp']);
const ALLOWED_JOB_TYPES = new Set(['full', 'incremental', 'mysql', 'postgres']);
const ALLOWED_NOTIFICATION_KEYS = new Set([
  'notification_smtp_host',
  'notification_smtp_port',
  'notification_smtp_user',
  'notification_smtp_pass',
  'notification_smtp_from',
  'notification_smtp_to',
  'notification_enabled_smtp',
  'notification_telegram_bot_token',
  'notification_telegram_chat_id',
  'notification_enabled_telegram',
  'notification_cpu_threshold',
  'notification_ram_threshold',
  'notify_on_downtime',
  'notify_on_backup_failed',
  'notify_on_backup_success',
  'notify_on_backup_started',
  'notify_on_destination_error',
  'notify_on_telemetry',
  'destination_check_interval_minutes',
]);
const BOOLEAN_NOTIFICATION_KEYS = new Set([
  'notification_enabled_smtp',
  'notification_enabled_telegram',
  'notify_on_downtime',
  'notify_on_backup_failed',
  'notify_on_backup_success',
  'notify_on_backup_started',
  'notify_on_destination_error',
  'notify_on_telemetry',
]);
const SECRET_NOTIFICATION_KEYS = new Set([
  'notification_smtp_pass',
  'notification_telegram_bot_token',
]);

if (!fs.existsSync(BACKUPS_DIR)) {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true, mode: 0o700 });
}

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isSafeArchiveName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 200 &&
    path.basename(name) === name &&
    !name.includes('..') &&
    /^[a-zA-Z0-9 _.-]+$/.test(name)
  );
}

function isValidCronExpression(expr) {
  if (typeof expr !== 'string') return false;
  const parts = expr.trim().split(/\s+/);
  if (parts.length < 5 || parts.length > 6) return false;
  const cronFieldRe = /^(\*|[0-9]+(-[0-9]+)?|[a-zA-Z]{3}(-[a-zA-Z]{3})?)(\/[0-9]+)?(,(\*|[0-9]+(-[0-9]+)?|[a-zA-Z]{3}(-[a-zA-Z]{3})?)(\/[0-9]+)?)*$/;
  return parts.every((p) => cronFieldRe.test(p));
}

function isValidTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 64) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch (_) {
    return false;
  }
}

function isForbiddenMetadataIp(ip) {
  if (!ip) return true;
  const normalized = ip.toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return isForbiddenMetadataIp(normalized.slice(7));
  }
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts[0] === 0) return true; // 0.0.0.0/8 unspecified
    if (parts[0] === 169 && parts[1] === 254) return true; // 169.254.0.0/16 cloud metadata / link-local
    if (parts[0] === 100 && parts[1] === 100 && parts[2] === 100 && parts[3] === 200) return true; // Alibaba IMDS
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '0:0:0:0:0:0:0:0') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (normalized.startsWith('fd00:ec2::')) return true; // AWS IPv6 IMDS
    return false;
  }
  return false;
}

function validateS3EndpointSyntax(endpointRaw) {
  let endpoint = String(endpointRaw || '').trim();
  if (!endpoint) return '';
  if (endpoint.length > 512 || /[\r\n\0\s]/.test(endpoint)) {
    throw new Error('Invalid S3 endpoint URL');
  }
  if (!/^https?:\/\//i.test(endpoint)) {
    endpoint = `https://${endpoint}`;
  }
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch (_) {
    throw new Error('Invalid S3 endpoint URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('S3 endpoint must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('S3 endpoint URL must not embed credentials');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'metadata.google.internal' ||
    host === 'metadata.aws.internal' ||
    host.endsWith('.internal') && host.includes('metadata') ||
    isForbiddenMetadataIp(host)
  ) {
    throw new Error('S3 endpoint host is not allowed');
  }
  return endpoint;
}

async function assertSafeS3EndpointAsync(endpointRaw) {
  const normalized = validateS3EndpointSyntax(endpointRaw);
  if (!normalized) return '';
  const hostname = new URL(normalized).hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) {
    if (isForbiddenMetadataIp(hostname)) {
      throw new Error('S3 endpoint IP is not allowed');
    }
    return normalized;
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isForbiddenMetadataIp(rec.address)) {
        throw new Error('S3 endpoint resolves to a restricted address');
      }
    }
  } catch (err) {
    if (err.message.includes('restricted')) throw err;
  }
  return normalized;
}

function validateSafeDbField(value, label) {
  if (typeof value !== 'string') throw new Error(`Invalid DB ${label}`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128 || trimmed.startsWith('-') || /[\0\r\n\s]/.test(trimmed)) {
    throw new Error(`Invalid DB ${label}`);
  }
  return trimmed;
}

function normalizeDbConfigInput(dbConfig, backupType, existingEncryptedJson = null) {
  if (!isPlainObject(dbConfig)) {
    throw new Error('Database details must be an object');
  }
  const host = validateSafeDbField(dbConfig.host || 'localhost', 'host');
  const defaultPort = backupType === 'mysql' ? '3306' : '5432';
  const portRaw =
    dbConfig.port !== undefined && dbConfig.port !== null && String(dbConfig.port).trim() !== ''
      ? String(dbConfig.port).trim()
      : defaultPort;
  const portNum = Number(portRaw);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error('Database port must be between 1 and 65535');
  }
  const user = validateSafeDbField(dbConfig.user || 'root', 'username');
  const database = validateSafeDbField(dbConfig.database, 'database name');

  let storedPassword = '';
  const rawPass = typeof dbConfig.password === 'string' ? dbConfig.password : '';
  if (rawPass.includes('\0')) {
    throw new Error('Invalid DB password');
  }
  if (rawPass === '********' && existingEncryptedJson) {
    try {
      const prev = JSON.parse(existingEncryptedJson);
      if (typeof prev.password === 'string' && prev.password) {
        storedPassword = isEncryptedPayload(prev.password) ? prev.password : encrypt(prev.password);
      }
    } catch (_) {}
  } else if (rawPass !== '' && rawPass !== '********') {
    storedPassword = encrypt(rawPass);
  }

  return {
    host,
    port: String(portNum),
    user,
    password: storedPassword,
    database,
  };
}

function redactDbJobSourcePaths(backupType, rawSourcePaths) {
  if (backupType !== 'mysql' && backupType !== 'postgres') {
    return rawSourcePaths;
  }
  try {
    const parsed = typeof rawSourcePaths === 'string' ? JSON.parse(rawSourcePaths) : rawSourcePaths;
    if (!isPlainObject(parsed)) return rawSourcePaths;
    const redacted = {
      ...parsed,
      password: parsed.password ? '********' : '',
    };
    return JSON.stringify(redacted);
  } catch (_) {
    return rawSourcePaths;
  }
}

function decryptJobSourcePathsForAgent(backupType, rawSourcePaths) {
  if (backupType !== 'mysql' && backupType !== 'postgres') {
    return rawSourcePaths;
  }
  try {
    const parsed = typeof rawSourcePaths === 'string' ? JSON.parse(rawSourcePaths) : rawSourcePaths;
    if (!isPlainObject(parsed)) return rawSourcePaths;
    return JSON.stringify({
      ...parsed,
      password: parsed.password ? (decryptOrLegacy(parsed.password) || '') : '',
    });
  } catch (_) {
    return rawSourcePaths;
  }
}

function redactHistoryRow(row) {
  return {
    ...row,
    source_paths: redactDbJobSourcePaths(row.backup_type, row.source_paths),
  };
}

function getRedactedDestinations() {
  const raw = db.prepare(`
    SELECT id, name, type, config, health_status, health_error, last_health_check
    FROM destinations
  `).all();
  return raw.map((d) => {
    const rawConfig = decrypt(d.config);
    let parsedConfig = {};
    if (rawConfig) {
      try {
        parsedConfig = JSON.parse(rawConfig);
        if (parsedConfig.secretAccessKey) parsedConfig.secretAccessKey = '********';
        if (parsedConfig.password) parsedConfig.password = '********';
      } catch (_) {}
    }
    return {
      id: d.id,
      name: d.name,
      type: d.type,
      config: parsedConfig,
      health_status: d.health_status || 'unknown',
      health_error: d.health_error || '',
      last_health_check: d.last_health_check || null,
    };
  });
}

async function assertSafeHostAsync(hostRaw) {
  const host = String(hostRaw || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host.length > 253) {
    throw new Error('Destination host is invalid');
  }
  if (
    host === 'metadata.google.internal' ||
    host === 'metadata.aws.internal' ||
    (host.endsWith('.internal') && host.includes('metadata'))
  ) {
    throw new Error('Destination host is not allowed');
  }
  if (net.isIP(host)) {
    if (isForbiddenMetadataIp(host)) {
      throw new Error('Destination IP is not allowed');
    }
    return host;
  }
  try {
    const records = await dns.lookup(host, { all: true });
    for (const rec of records) {
      if (isForbiddenMetadataIp(rec.address)) {
        throw new Error('Destination host resolves to a restricted address');
      }
    }
  } catch (err) {
    if (err.message.includes('restricted') || err.message.includes('not allowed')) throw err;
  }
  return host;
}

function buildSshHostVerifier(expectedRaw) {
  const expected = typeof expectedRaw === 'string' ? expectedRaw.trim() : '';
  if (!expected) return undefined;
  return (keyBuffer) => {
    try {
      const digest = crypto.createHash('sha256').update(keyBuffer).digest();
      const actualBase64 = `SHA256:${digest.toString('base64').replace(/=+$/, '')}`;
      if (expected.startsWith('SHA256:')) {
        const a = Buffer.from(actualBase64);
        const b = Buffer.from(expected);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      }
      const actualHex = digest.toString('hex');
      const normalizedExpected = expected.replace(/:/g, '').toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(normalizedExpected)) return false;
      return crypto.timingSafeEqual(Buffer.from(actualHex), Buffer.from(normalizedExpected));
    } catch (_) {
      return false;
    }
  };
}

function sanitizeDestinationError(err, config = {}) {
  let msg = String(err && err.message ? err.message : err || 'Destination connection failed');
  for (const secret of [config.password, config.secretAccessKey, config.accessKeyId]) {
    if (typeof secret === 'string' && secret.length >= 4) {
      msg = msg.split(secret).join('[REDACTED]');
    }
  }
  return msg;
}

async function probeDestinationConnection(type, normalized) {
  if (type === 's3') {
    const s3Opts = {
      region: normalized.region,
      credentials: {
        accessKeyId: normalized.accessKeyId,
        secretAccessKey: normalized.secretAccessKey,
      },
    };
    if (normalized.endpoint) {
      s3Opts.endpoint = await assertSafeS3EndpointAsync(normalized.endpoint);
      s3Opts.forcePathStyle = true;
    }
    const client = new S3Client(s3Opts);
    await client.send(
      new HeadBucketCommand({ Bucket: normalized.bucket }),
      { abortSignal: AbortSignal.timeout(10000) }
    );
    return;
  }

  await assertSafeHostAsync(normalized.host);

  if (type === 'ftp') {
    const client = new ftp.Client(10000);
    try {
      await client.access({
        host: normalized.host,
        port: Number(normalized.port) || 21,
        user: normalized.user,
        password: normalized.password,
        secure: Boolean(normalized.secure),
      });
    } finally {
      client.close();
    }
    return;
  }

  if (type === 'sftp' || type === 'scp') {
    const sftp = new SftpClient();
    const hostVerifier = buildSshHostVerifier(normalized.hostFingerprint);
    try {
      await sftp.connect({
        host: normalized.host,
        port: Number(normalized.port) || 22,
        username: normalized.user,
        password: normalized.password,
        readyTimeout: 10000,
        ...(hostVerifier ? { hostVerifier } : {}),
      });
    } finally {
      try { await sftp.end(); } catch (_) {}
    }
    return;
  }

  throw new Error(`Unsupported destination type: ${type}`);
}

function resolveDestinationSecret(providedValue, existingEncryptedJson, fieldName) {
  const isMaskedOrEmpty =
    providedValue === undefined ||
    providedValue === null ||
    providedValue === '' ||
    providedValue === '********';

  if (isMaskedOrEmpty && existingEncryptedJson) {
    try {
      const decrypted = decrypt(existingEncryptedJson);
      if (decrypted) {
        const prev = JSON.parse(decrypted);
        if (typeof prev[fieldName] === 'string' && prev[fieldName]) {
          return prev[fieldName];
        }
      }
    } catch (_) {}
  }

  return typeof providedValue === 'string' ? providedValue : '';
}

function normalizeDestinationConfig(type, config, existingEncryptedJson = null) {
  if (typeof type !== 'string' || !ALLOWED_DEST_TYPES.has(type)) {
    throw new Error('Destination type must be s3, ftp, sftp, or scp');
  }
  if (!isPlainObject(config)) {
    throw new Error('Destination config must be a JSON object');
  }

  if (type === 's3') {
    const endpoint = typeof config.endpoint === 'string' && config.endpoint.trim()
      ? validateS3EndpointSyntax(config.endpoint)
      : '';
    const region = typeof config.region === 'string' ? config.region.trim() : '';
    const bucket = typeof config.bucket === 'string' ? config.bucket.trim() : '';
    const accessKeyId = typeof config.accessKeyId === 'string' ? config.accessKeyId.trim() : '';
    const secretAccessKey = resolveDestinationSecret(config.secretAccessKey, existingEncryptedJson, 'secretAccessKey');

    if (
      !/^[a-z0-9-]+$/.test(region) ||
      !bucket ||
      !accessKeyId ||
      !secretAccessKey.trim()
    ) {
      throw new Error('Invalid S3 region, bucket, or credentials.');
    }
    return { endpoint, bucket, region, accessKeyId, secretAccessKey };
  }

  const host = typeof config.host === 'string' ? config.host.trim() : '';
  const user = typeof config.user === 'string' ? config.user.trim() : '';
  const password = resolveDestinationSecret(config.password, existingEncryptedJson, 'password');

  if (
    !/^[a-zA-Z0-9.-]{1,253}$/.test(host) ||
    !user ||
    !password
  ) {
    throw new Error('Valid host, username, and password are required.');
  }

  if (type === 'sftp' || type === 'scp') {
    const portNum = Number(config.port || 22);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error('Port must be between 1 and 65535.');
    }
    const hostFingerprint = typeof config.hostFingerprint === 'string' ? config.hostFingerprint.trim() : '';
    return { host, port: String(portNum), user, password, hostFingerprint };
  }

  if (config.port !== undefined && config.port !== null && String(config.port).trim() !== '') {
    const portNum = Number(config.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error('Port must be between 1 and 65535.');
    }
    return { host, port: String(portNum), user, password };
  }

  return { host, user, password };
}

function isOriginAllowed(origin, requestHost) {
  if (!origin) return true; // Non-browser clients (agents, CLI)
  let parsed;
  try {
    parsed = new URL(origin);
  } catch (_) {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const hostname = parsed.hostname.toLowerCase();
  const domain = (getSetting('domain') || '').toLowerCase();

  if (domain && domain !== 'localhost') {
    if (hostname === domain) return true;
    if (process.env.NODE_ENV !== 'production' && (hostname === 'localhost' || hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  }

  // Bootstrap / IP-only / local dev mode: allow localhost or strict same-host origin
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return true;
  }
  if (requestHost && parsed.host.toLowerCase() === String(requestHost).toLowerCase()) {
    return true;
  }
  return false;
}

const corsOptionsDelegate = (req, cb) => {
  if (isOriginAllowed(req.headers.origin, req.headers.host)) {
    cb(null, { origin: true, credentials: true, methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] });
  } else {
    cb(null, { origin: false });
  }
};

app.use(cors(corsOptionsDelegate));
app.use(express.json({ limit: '100kb' }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: corsOptionsDelegate,
  pingInterval: 20000,
  pingTimeout: 20000,
  allowRequest: (req, cb) => {
    cb(null, isOriginAllowed(req.headers.origin, req.headers.host));
  },
});

// Periodically purge expired sessions so stale rows do not accumulate
setInterval(() => {
  try {
    db.prepare("DELETE FROM sessions WHERE created_at <= datetime('now', '-24 hours')").run();
  } catch (_) {}
}, 60 * 60 * 1000).unref();

function isHttpsRequest(req) {
  return Boolean(
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    getSetting('ssl_enabled') === 'true'
  );
}

function requireAdmin(req, res, next) {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ error: 'Forbidden: Admin privileges required' });
  }
}

// Rate limiter for login — 10 attempts per 15 minutes per IP
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again in 15 minutes.' },
});

// General API rate limiter — 150 requests per minute per IP
const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 150,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down.' },
});

// Stricter rate limiter for state-mutating & sensitive admin operations
const strictLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded for sensitive operations. Try again shortly.' },
});

app.use('/api/', generalLimiter);

app.post('/api/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }
  if (password.length > 1024) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const user = db.prepare('SELECT id, password_hash, username, role FROM users WHERE username = ?').get(username.trim());
  if (user && verifyPassword(password, user.password_hash)) {
    if (needsRehash(user.password_hash)) {
      try {
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), user.id);
      } catch (_) {}
    }

    const sessionId = crypto.randomUUID();
    db.prepare('INSERT INTO sessions (id, user_id) VALUES (?, ?)').run(sessionId, user.id);

    res.cookie('aegissight_session', sessionId, {
      httpOnly: true,
      secure: isHttpsRequest(req),
      sameSite: 'strict',
      maxAge: 24 * 60 * 60 * 1000, // 1 day
    });

    res.json({ username: user.username, role: user.role });
  } else {
    res.status(401).json({ error: 'Invalid credentials' });
  }
});

app.post('/api/logout', (req, res) => {
  const sessionId = req.cookies?.aegissight_session;
  if (sessionId && typeof sessionId === 'string') {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
    res.clearCookie('aegissight_session', {
      httpOnly: true,
      secure: isHttpsRequest(req),
      sameSite: 'strict',
    });
  }
  res.json({ success: true });
});

function verifyToken(req, res, next) {
  if (req.path === '/api/login' || req.path === '/api/logout' || req.path === '/api/install.sh') {
    return next();
  }

  let token = req.cookies?.aegissight_session;
  let isAgent = false;

  const authHeader = req.headers.authorization;
  if (!token && authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
    isAgent = true;
  }

  if (!token || typeof token !== 'string') {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!isAgent) {
    // 1. Dashboard User Authentication — with 24h expiry check
    const session = db.prepare(
      "SELECT user_id FROM sessions WHERE id = ? AND created_at > datetime('now', '-24 hours')"
    ).get(token);

    if (session) {
      const user = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(session.user_id);
      if (user) {
        req.user = user;
        req.isAgent = false;
        return next();
      }
    }

    db.prepare('DELETE FROM sessions WHERE id = ?').run(token);
    res.clearCookie('aegissight_session', {
      httpOnly: true,
      secure: isHttpsRequest(req),
      sameSite: 'strict',
    });
    return res.status(401).json({ error: 'Unauthorized Session' });
  }

  // 2. Agent Authentication (Strictly Scoped + Single-Row Lookup; GET only)
  const agentPathMatch = req.path.match(/^\/api\/agents\/([^\/]+)(?:\/jobs)?$/);
  const isAgentBundle = req.path === '/api/agent-bundle.js' || req.path === '/api/backup-bundle.js';

  if (req.method === 'GET' && (agentPathMatch || isAgentBundle)) {
    const agentId = agentPathMatch ? agentPathMatch[1] : req.query.agent_id;
    if (typeof agentId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(agentId)) {
      const agent = db.prepare('SELECT token_hash FROM agents WHERE id = ?').get(agentId);
      if (agent && agent.token_hash && verifyAgentToken(token, agent.token_hash)) {
        req.isAgent = true;
        req.agentId = agentId;
        return next();
      }
    }
  }

  return res.status(401).json({ error: 'Unauthorized Access' });
}

app.use(verifyToken);

app.get('/api/me', (req, res) => {
  if (req.isAgent || !req.user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json({ id: req.user.id, username: req.user.username, role: req.user.role });
});

app.get('/api/dashboard/summary', (req, res) => {
  try {
    const agents = db.prepare('SELECT id, name, hostname, ip_address, platform, status, last_seen, cpu_load, ram_usage, uptime FROM agents').all();
    const withHistory = agents.map((agent) => {
      try {
        const sh = db.prepare(`
          SELECT hour_bucket, status FROM agent_status_history
          WHERE agent_id = ?
          ORDER BY hour_bucket DESC LIMIT 24
        `).all(agent.id);
        return { ...agent, status_history: sh.reverse() };
      } catch (_) {
        return { ...agent, status_history: [] };
      }
    });

    const rawHistory = db.prepare(`
      SELECT h.*, j.name as job_name, j.backup_type, j.source_paths, j.exclude_paths, a.hostname as agent_hostname
      FROM backup_history h
      JOIN backup_jobs j ON h.job_id = j.id
      JOIN agents a ON j.agent_id = a.id
      ORDER BY h.start_time DESC LIMIT 50
    `).all();
    const history = rawHistory.map(redactHistoryRow);

    const downtime = db.prepare(`
      SELECT e.*, a.name as agent_name, a.hostname as agent_hostname
      FROM agent_downtime_events e
      JOIN agents a ON e.agent_id = a.id
      ORDER BY e.start_time DESC LIMIT 20
    `).all();

    const destinations = getRedactedDestinations();

    res.json({
      agents: withHistory,
      history,
      downtime,
      destinations,
      server_time: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load dashboard summary' });
  }
});

app.get('/api/agents/:id/summary', (req, res) => {
  try {
    const { id } = req.params;
    const agent = db.prepare('SELECT id, name, hostname, ip_address, platform, status, last_seen, cpu_load, ram_usage, uptime FROM agents WHERE id = ?').get(id);
    if (!agent) return res.status(404).json({ error: 'Agent not found' });

    let status_history = [];
    try {
      const sh = db.prepare(`
        SELECT hour_bucket, status FROM agent_status_history
        WHERE agent_id = ?
        ORDER BY hour_bucket DESC LIMIT 24
      `).all(id);
      status_history = sh.reverse();
    } catch (_) {}

    const rawHistory = db.prepare(`
      SELECT h.*, j.name as job_name, j.backup_type, j.source_paths, j.exclude_paths
      FROM backup_history h
      JOIN backup_jobs j ON h.job_id = j.id
      WHERE j.agent_id = ?
      ORDER BY h.start_time DESC LIMIT 50
    `).all(id);
    const history = rawHistory.map(redactHistoryRow);

    const rawJobs = db.prepare('SELECT * FROM backup_jobs WHERE agent_id = ?').all(id);
    const jobs = rawJobs.map((j) => ({
      ...j,
      source_paths: redactDbJobSourcePaths(j.backup_type, j.source_paths),
    }));

    const destinations = getRedactedDestinations();

    res.json({
      agent: { ...agent, status_history },
      history,
      jobs,
      destinations,
      server_time: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load agent summary' });
  }
});

app.get('/api/users', requireAdmin, (req, res) => {
  const users = db.prepare('SELECT id, username, role, created_at FROM users').all();
  res.json(users);
});

app.post('/api/users', strictLimiter, requireAdmin, (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_-]{3,32}$/.test(username)) {
    return res.status(400).json({ error: 'Username must be 3-32 alphanumeric characters.' });
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 1024) {
    return res.status(400).json({ error: 'Password must be 8-1024 characters.' });
  }
  try {
    db.prepare('INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)')
      .run(`user_${crypto.randomUUID()}`, username, hashPassword(password));
    res.status(201).json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'Username taken' : 'Failed to create user' });
  }
});

app.put('/api/users/:id/reset', strictLimiter, requireAdmin, (req, res) => {
  const { newPassword } = req.body || {};
  if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 1024) {
    return res.status(400).json({ error: 'Password must be 8-1024 characters.' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), req.params.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.params.id);
  res.json({ success: true });
});

app.delete('/api/users/:id', strictLimiter, requireAdmin, (req, res) => {
  if (req.user && req.user.id === req.params.id) {
    return res.status(400).json({ error: 'You cannot delete your own active account.' });
  }
  const count = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  if (count <= 1) return res.status(400).json({ error: 'Cannot delete the only remaining user.' });

  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

app.get('/api/settings', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const result = {};
  rows.forEach((r) => {
    if (SECRET_NOTIFICATION_KEYS.has(r.key)) {
      result[r.key] = r.value ? '********' : '';
    } else {
      result[r.key] = r.value;
    }
  });
  res.json(result);
});

app.post('/api/settings/timezone', requireAdmin, (req, res) => {
  const { timezone } = req.body || {};
  if (timezone !== undefined && timezone !== null && timezone !== '') {
    if (!isValidTimezone(timezone)) {
      return res.status(400).json({ error: 'Invalid IANA timezone identifier' });
    }
    setSetting('timezone', timezone.trim());
  }
  res.json({ success: true });
});

app.post('/api/settings/domain', strictLimiter, requireAdmin, (req, res) => {
  const { domain } = req.body || {};
  if (typeof domain !== 'string' || !/^[a-zA-Z0-9.-]{1,253}$/.test(domain) || domain.includes('..')) {
    return res.status(400).json({ error: 'Valid domain is required' });
  }
  setSetting('domain', domain);
  res.json({ success: true, domain });
});

app.post('/api/settings/email', strictLimiter, requireAdmin, (req, res) => {
  const { email } = req.body || {};
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Valid email is required' });
  }
  setSetting('letsencrypt_email', email);
  res.json({ success: true });
});

app.post('/api/settings/notifications', strictLimiter, requireAdmin, (req, res) => {
  const payload = req.body;
  if (!isPlainObject(payload)) {
    return res.status(400).json({ error: 'Invalid settings payload' });
  }

  if (payload.notification_smtp_port !== undefined && payload.notification_smtp_port !== '') {
    const portNum = Number(payload.notification_smtp_port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return res.status(400).json({ error: 'SMTP port must be between 1 and 65535' });
    }
  }
  if (payload.notification_cpu_threshold !== undefined) {
    const cpuVal = Number(payload.notification_cpu_threshold);
    if (!Number.isFinite(cpuVal) || cpuVal <= 0 || cpuVal > 1000) {
      return res.status(400).json({ error: 'CPU threshold must be a positive number' });
    }
  }
  if (payload.notification_ram_threshold !== undefined) {
    const ramVal = Number(payload.notification_ram_threshold);
    if (!Number.isFinite(ramVal) || ramVal < 1 || ramVal > 100) {
      return res.status(400).json({ error: 'RAM threshold must be between 1 and 100' });
    }
  }
  if (payload.destination_check_interval_minutes !== undefined) {
    const intervalVal = Number(payload.destination_check_interval_minutes);
    if (!Number.isInteger(intervalVal) || intervalVal < 0 || intervalVal > 1440) {
      return res.status(400).json({ error: 'Destination check interval must be an integer between 0 and 1440 minutes' });
    }
  }

  for (const [key, rawVal] of Object.entries(payload)) {
    if (!ALLOWED_NOTIFICATION_KEYS.has(key)) continue;
    if (BOOLEAN_NOTIFICATION_KEYS.has(key)) {
      const normalizedBool = rawVal === true || rawVal === 'true' ? 'true' : 'false';
      setSetting(key, normalizedBool);
      continue;
    }
    const strVal = rawVal === undefined || rawVal === null ? '' : String(rawVal);

    if (SECRET_NOTIFICATION_KEYS.has(key)) {
      if (strVal === '********') {
        const existing = getSetting(key);
        if (existing && !isEncryptedPayload(existing)) {
          setSetting(key, encrypt(existing));
        }
        continue;
      }
      setSetting(key, strVal ? encrypt(strVal) : '');
    } else {
      setSetting(key, strVal.slice(0, 512));
    }
  }
  scheduleDestinationHealthCheck();
  res.json({ success: true });
});

app.get('/api/notifications/logs', requireAdmin, (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT id, event_type, channel, status, subject, message, error, created_at
      FROM notification_logs
      ORDER BY id DESC
      LIMIT 100
    `).all();
    res.json(rows);
  } catch (err) {
    console.error('Error fetching notification logs:', err);
    res.status(500).json({ error: 'Failed to load notification delivery logs' });
  }
});

app.delete('/api/notifications/logs', strictLimiter, requireAdmin, (req, res) => {
  try {
    db.prepare('DELETE FROM notification_logs').run();
    res.json({ success: true });
  } catch (err) {
    console.error('Error clearing notification logs:', err);
    res.status(500).json({ error: 'Failed to clear notification delivery logs' });
  }
});

app.post('/api/settings/notifications/test-smtp', strictLimiter, requireAdmin, async (req, res) => {
  const body = req.body;
  if (!isPlainObject(body)) {
    return res.status(400).json({ error: 'Invalid SMTP configuration payload' });
  }
  try {
    const resolvedPass =
      body.pass === '********' ? decryptOrLegacy(getSetting('notification_smtp_pass')) : body.pass;
    await testSmtpSettings({ ...body, pass: resolvedPass });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message || 'SMTP test failed' });
  }
});

app.post('/api/settings/notifications/test-telegram', strictLimiter, requireAdmin, async (req, res) => {
  const body = req.body;
  if (!isPlainObject(body)) {
    return res.status(400).json({ error: 'Invalid Telegram configuration payload' });
  }
  try {
    const resolvedToken =
      body.token === '********' ? decryptOrLegacy(getSetting('notification_telegram_bot_token')) : body.token;
    await testTelegramSettings({ ...body, token: resolvedToken });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Telegram test failed' });
  }
});

app.post('/api/settings/ssl', strictLimiter, requireAdmin, async (req, res) => {
  const domain = getSetting('domain');
  const email = getSetting('letsencrypt_email');

  if (!domain || domain === 'localhost' || !/^[a-zA-Z0-9.-]{1,253}$/.test(domain) || domain.includes('..')) {
    return res.status(400).json({ error: 'A valid domain must be configured before enabling SSL.' });
  }
  if (!email) {
    return res.status(400).json({ error: 'Let\'s Encrypt email must be configured before enabling SSL.' });
  }

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Transfer-Encoding', 'chunked');
  res.write(`[AegisSight] Starting SSL provisioning for ${domain}...\n`);

  let tmpDir = null;
  try {
    if (process.env.CERTBOT_CONTAINER && !fs.existsSync('/var/run/docker.sock')) {
      throw new Error(
        `Automatic container orchestration via docker.sock is disabled for container hardening. On the host run: docker compose exec certbot certbot certonly --webroot -w /var/www/certbot -d ${domain} --email ${email} --agree-tos --non-interactive`
      );
    }

    const cmd = process.env.CERTBOT_CONTAINER ? 'docker' : 'certbot';
    const args = process.env.CERTBOT_CONTAINER
      ? ['exec', process.env.CERTBOT_CONTAINER, 'certbot', 'certonly', '--webroot', '-w', '/var/www/certbot', '-d', domain, '--email', email, '--agree-tos', '--non-interactive', '--force-renewal']
      : ['certonly', '--webroot', '-w', '/var/www/certbot', '-d', domain, '--email', email, '--agree-tos', '--non-interactive', '--force-renewal'];

    res.write('[AegisSight] Requesting SSL certificate from Let\'s Encrypt...\n');
    const certbotResult = spawnSync(cmd, args, { timeout: 120000 });
    const stdout = certbotResult.stdout?.toString() || '';
    const stderr = certbotResult.stderr?.toString() || '';
    res.write(stdout + '\n' + stderr + '\n');

    if (certbotResult.status !== 0) {
      throw new Error(`Certbot failed with exit code ${certbotResult.status}`);
    }

    res.write('[AegisSight] Certificate obtained! Updating Nginx configuration...\n');
    setSetting('ssl_enabled', 'true');

    if (process.env.NGINX_CONTAINER) {
      const nginxConfTemplatePath = path.join(__dirname, 'nginx/nginx.conf');
      const fallbackTemplatePath = path.join(__dirname, '../../nginx/nginx.conf');
      const templatePath = fs.existsSync(nginxConfTemplatePath) ? nginxConfTemplatePath : fallbackTemplatePath;
      const rendered = fs.readFileSync(templatePath, 'utf8').replace(/\$\{DOMAIN\}/g, domain);
      const nginxContainer = process.env.NGINX_CONTAINER;

      const sharedConfigPath = '/etc/nginx/conf.d/default.conf';
      try {
        fs.writeFileSync(sharedConfigPath, rendered);
        res.write('[AegisSight] Wrote SSL configuration directly to shared volume.\n');
      } catch (_) {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-nginx-'));
        const tmpConfPath = path.join(tmpDir, 'default.conf');
        fs.writeFileSync(tmpConfPath, rendered, { mode: 0o600 });
        const cpResult = spawnSync('docker', ['cp', tmpConfPath, `${nginxContainer}:/etc/nginx/conf.d/default.conf`], { timeout: 30000 });
        if (cpResult.status !== 0) throw new Error(cpResult.stderr?.toString() || 'docker cp failed');
        res.write('[AegisSight] Copied SSL configuration to Nginx container.\n');
      }

      const reloadResult = spawnSync('docker', ['exec', nginxContainer, 'nginx', '-s', 'reload'], { timeout: 30000 });
      if (reloadResult.status !== 0) throw new Error(reloadResult.stderr?.toString() || 'nginx reload failed');
      res.write('[AegisSight] Nginx reloaded with SSL configuration.\n');
    }

    res.write(`[AegisSight] ✓ SSL enabled successfully! Your dashboard is now live at https://${domain}\n`);
    res.end();
  } catch (err) {
    res.write(`[AegisSight] ✗ SSL provisioning failed: ${err.message}\n`);
    res.end();
  } finally {
    if (tmpDir) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  }
});

// ── Update & Rollback APIs ────────────────────────────────────────────────────

function getGitHubRelease() {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.github.com',
      path: `/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`,
      headers: { 'User-Agent': 'AegisSight-Updater/1.0' },
      timeout: 8000,
    };
    https.get(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const dbNum = pb[i] || 0;
    if (da !== dbNum) return da > dbNum ? 1 : -1;
  }
  return 0;
}

function getCurrentGitCommit() {
  if (process.env.APP_COMMIT && /^[a-zA-Z0-9_-]{4,40}$/.test(process.env.APP_COMMIT)) {
    return process.env.APP_COMMIT.slice(0, 7);
  }
  try {
    const repoRoot = path.join(__dirname, '../..');
    if (!fs.existsSync(path.join(repoRoot, '.git'))) {
      return '';
    }
    const result = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, timeout: 3000 });
    return result.status === 0 ? (result.stdout?.toString().trim() || '') : '';
  } catch (_) {
    return '';
  }
}

function getSelfUpdateCapability() {
  const repoRoot = path.join(__dirname, '../..');
  if (!fs.existsSync(path.join(repoRoot, '.git'))) {
    return {
      canSelfUpdate: false,
      reason: 'In-container Docker updates are disabled for security. Run ./update.sh on the host server.',
    };
  }
  const hasGitBin = spawnSync('git', ['--version'], { timeout: 2000 }).status === 0;
  if (!hasGitBin) {
    return {
      canSelfUpdate: false,
      reason: 'git CLI is not available inside this container. Run ./update.sh on the host server.',
    };
  }
  if (fs.existsSync('/.dockerenv') && !fs.existsSync('/var/run/docker.sock')) {
    return {
      canSelfUpdate: false,
      reason: 'In-container Docker updates are disabled (docker.sock not mounted). Run ./update.sh on the host server.',
    };
  }
  return { canSelfUpdate: true, reason: '' };
}

async function createSnapshot(label) {
  const safeLabel = String(label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const currentVersion = getSetting('app_version') || '0.8.1';
  const commit = (getCurrentGitCommit() || `v${currentVersion}`).replace(/[^a-zA-Z0-9._-]/g, '');
  const snapName = `${timestamp}__${safeLabel}__${commit}.sqlite`;
  const snapPath = path.join(BACKUPS_DIR, snapName);
  if (fs.existsSync(DB_PATH)) {
    await db.backup(snapPath);
    try { fs.chmodSync(snapPath, 0o600); } catch (_) {}
  }
  return { snapName, snapPath, timestamp, commit };
}

app.get('/api/update/status', requireAdmin, async (req, res) => {
  try {
    const currentVersion = getSetting('app_version') || '0.8.1';
    const currentCommit = getCurrentGitCommit();
    const { canSelfUpdate, reason: selfUpdateDisabledReason } = getSelfUpdateCapability();
    let latestRelease = null;
    let updateAvailable = false;

    try {
      const release = await getGitHubRelease();
      if (release && release.tag_name) {
        const latestVer = release.tag_name.replace(/^v/, '');
        latestRelease = {
          version: latestVer,
          tag: release.tag_name,
          url: release.html_url,
          body: release.body,
        };
        updateAvailable = compareSemver(latestVer, currentVersion) > 0;
      }
    } catch (_) {
      // GitHub unreachable — still return current info
    }

    const hostUpdateCommand = latestRelease
      ? `cd ~/AegisSight && ./update.sh --version ${latestRelease.tag}`
      : 'cd ~/AegisSight && ./update.sh';

    res.json({
      currentVersion,
      currentCommit,
      latestRelease,
      updateAvailable,
      canSelfUpdate,
      selfUpdateDisabledReason,
      hostUpdateCommand,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to check update status' });
  }
});

app.post('/api/update/apply', strictLimiter, requireAdmin, async (req, res) => {
  const repoRoot = path.join(__dirname, '../..');

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Transfer-Encoding', 'chunked');
  const log = (msg) => res.write(msg + '\n');

  try {
    log('[AegisSight] ─── Starting Update Process ───────────────────');

    const { canSelfUpdate, reason } = getSelfUpdateCapability();
    if (!canSelfUpdate) {
      throw new Error(reason);
    }

    log('[AegisSight] Step 1/4: Creating database snapshot...');
    const { snapName } = await createSnapshot('pre-update');
    log(`[AegisSight] ✓ Snapshot saved: ${snapName}`);

    const prevCommit = getCurrentGitCommit() || 'unknown';
    log(`[AegisSight] Current commit: ${prevCommit}`);

    // Preserve local SSL nginx config before pulling updates
    const defaultConfPath = path.join(repoRoot, 'nginx/conf.d/default.conf');
    let nginxSslBackup = null;
    if (fs.existsSync(defaultConfPath)) {
      const diffCheck = spawnSync('git', ['diff', '--quiet', '--', 'nginx/conf.d/default.conf'], { cwd: repoRoot });
      if (diffCheck.status !== 0) {
        nginxSslBackup = fs.readFileSync(defaultConfPath, 'utf8');
        spawnSync('git', ['checkout', '--', 'nginx/conf.d/default.conf'], { cwd: repoRoot });
      }
    }

    log('[AegisSight] Step 2/4: Pulling latest code from GitHub...');
    const pullResult = spawnSync('git', ['pull', 'origin', 'main'], { cwd: repoRoot, timeout: 60000 });
    if (pullResult.status !== 0) throw new Error(pullResult.stderr?.toString() || 'git pull failed');
    log(pullResult.stdout?.toString() || 'Already up to date.');

    if (nginxSslBackup && nginxSslBackup.includes('ssl_certificate')) {
      const domainMatch = nginxSslBackup.match(/\/etc\/letsencrypt\/live\/([^/]+)\//);
      const sslTemplatePath = path.join(repoRoot, 'nginx/nginx.conf');
      if (domainMatch && fs.existsSync(sslTemplatePath)) {
        const rendered = fs.readFileSync(sslTemplatePath, 'utf8').replace(/\$\{DOMAIN\}/g, domainMatch[1]);
        fs.writeFileSync(defaultConfPath, rendered);
        log(`[AegisSight] ✓ Preserved SSL Nginx configuration for ${domainMatch[1]}`);
      } else {
        fs.writeFileSync(defaultConfPath, nginxSslBackup);
      }
    }

    const newCommit = getCurrentGitCommit() || 'unknown';
    log(`[AegisSight] ✓ Updated to commit: ${newCommit}`);

    log('[AegisSight] Step 3/4: Rebuilding containers (this may take a minute)...');
    const composeResult = spawnSync('docker', ['compose', 'up', '-d', '--build'], { cwd: repoRoot, timeout: 300000 });
    if (composeResult.status !== 0) throw new Error(composeResult.stderr?.toString() || 'docker compose failed');
    log(composeResult.stdout?.toString() || '[AegisSight] Containers rebuilt and restarted.');

    const newVersion = (() => {
      try {
        return JSON.parse(fs.readFileSync(path.join(repoRoot, 'master-app/backend/package.json'), 'utf8')).version;
      } catch (_) {
        return getSetting('app_version');
      }
    })();
    setSetting('app_version', newVersion);

    log('[AegisSight] Step 4/4: Done!');
    log(`[AegisSight] ✓ AegisSight updated to v${newVersion} successfully!`);
    log('[AegisSight] ─────────────────────────────────────────────────');
    res.end();
  } catch (err) {
    log(`[AegisSight] ✗ Update failed: ${err.message}`);
    log('[AegisSight] Use ./update.sh on the host server or Rollback below to restore a DB snapshot.');
    res.end();
  }
});

app.get('/api/update/backups', requireAdmin, (req, res) => {
  try {
    const files = fs.readdirSync(BACKUPS_DIR)
      .filter((f) => f.endsWith('.sqlite'))
      .map((f) => {
        const stat = fs.statSync(path.join(BACKUPS_DIR, f));
        const parts = f.replace('.sqlite', '').split('__');
        return {
          filename: f,
          timestamp: parts[0] || '',
          label: parts[1] || 'manual',
          commit: parts[2] || 'unknown',
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(files);
  } catch (err) {
    res.status(500).json({ error: 'Failed to list snapshots' });
  }
});

app.post('/api/update/snapshot', strictLimiter, requireAdmin, async (req, res) => {
  try {
    const { snapName, timestamp, commit } = await createSnapshot('manual');
    res.json({ success: true, filename: snapName, timestamp, commit });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create snapshot' });
  }
});

app.post('/api/update/rollback', strictLimiter, requireAdmin, async (req, res) => {
  const { filename } = req.body || {};
  if (typeof filename !== 'string' || !filename.trim()) {
    return res.status(400).json({ error: 'filename is required' });
  }

  const safeName = path.basename(filename);
  if (safeName !== filename || !/^[a-zA-Z0-9._-]+\.sqlite$/.test(safeName)) {
    return res.status(400).json({ error: 'Invalid snapshot filename' });
  }

  const filePath = path.join(BACKUPS_DIR, safeName);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return res.status(404).json({ error: 'Snapshot not found' });
  }

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Transfer-Encoding', 'chunked');
  const log = (msg) => res.write(msg + '\n');

  try {
    log('[AegisSight] ─── Starting Rollback ─────────────────────────');
    log('[AegisSight] Creating safety snapshot of current state...');
    const { snapName } = await createSnapshot('pre-rollback');
    log(`[AegisSight] ✓ Safety snapshot: ${snapName}`);

    log(`[AegisSight] Restoring: ${safeName}...`);
    try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
    db.close();

    for (const sidecar of [`${DB_PATH}-wal`, `${DB_PATH}-shm`]) {
      if (fs.existsSync(sidecar)) {
        fs.unlinkSync(sidecar);
      }
    }
    fs.copyFileSync(filePath, DB_PATH);
    try { fs.chmodSync(DB_PATH, 0o600); } catch (_) {}
    log('[AegisSight] ✓ Database restored cleanly.');

    if (fs.existsSync('/var/run/docker.sock')) {
      try {
        const backendContainer = process.env.BACKEND_CONTAINER || 'aegissight-backend';
        const result = spawnSync('docker', ['restart', backendContainer], { timeout: 30000 });
        if (result.status === 0) {
          log('[AegisSight] ✓ Backend container restarted with restored database.');
        } else {
          throw new Error(result.stderr?.toString() || 'docker restart failed');
        }
      } catch (_) {
        log('[AegisSight] ↻ Restarting backend service to reload restored database...');
      }
    } else {
      log('[AegisSight] ↻ Restarting backend service to reload restored database...');
    }

    log('[AegisSight] ✓ Rollback complete.');
    log('[AegisSight] ─────────────────────────────────────────────────');
    res.end();

    if (process.env.DISABLE_ROLLBACK_EXIT !== 'true') {
      setTimeout(() => {
        try { io.close(); } catch (_) {}
        try { server.close(); } catch (_) {}
        process.exit(0);
      }, 250).unref();
    }
  } catch (err) {
    log(`[AegisSight] ✗ Rollback failed: ${err.message}`);
    res.end();
  }
});

// ── Agents & Jobs APIs ────────────────────────────────────────────────────────

app.get('/api/agents', (req, res) => {
  const agents = db.prepare('SELECT id, name, hostname, ip_address, platform, status, last_seen, cpu_load, ram_usage, uptime FROM agents').all();
  const withHistory = agents.map((agent) => {
    try {
      const sh = db.prepare(`
        SELECT hour_bucket, status FROM agent_status_history
        WHERE agent_id = ?
        ORDER BY hour_bucket DESC LIMIT 24
      `).all(agent.id);
      return { ...agent, status_history: sh.reverse() };
    } catch (_) {
      return { ...agent, status_history: [] };
    }
  });
  res.json(withHistory);
});

app.post('/api/agents', strictLimiter, requireAdmin, (req, res) => {
  const { id } = req.body || {};
  if (typeof id !== 'string' || !id) return res.status(400).json({ error: 'Agent ID is required' });
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
    return res.status(400).json({ error: 'Agent ID must be 1-64 alphanumeric characters (hyphens and underscores allowed).' });
  }
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashAgentToken(rawToken);
  try {
    db.prepare(`
      INSERT INTO agents (id, status, token_hash)
      VALUES (?, 'offline', ?)
      ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash
    `).run(id, tokenHash);
    res.status(201).json({ success: true, id, token: rawToken });
  } catch (err) {
    res.status(500).json({ error: 'Failed to register agent enrollment token' });
  }
});

app.get('/api/agents/:id', (req, res) => {
  if (req.isAgent && req.agentId !== req.params.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const agent = db.prepare('SELECT id, name, hostname, ip_address, platform, status, last_seen, cpu_load, ram_usage, uptime FROM agents WHERE id = ?').get(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  res.json(agent);
});

app.post('/api/agents/:id/rename', strictLimiter, requireAdmin, (req, res) => {
  const { name } = req.body || {};
  if (name !== null && name !== undefined && typeof name !== 'string') {
    return res.status(400).json({ error: 'Name must be a string' });
  }
  const trimmed = typeof name === 'string' ? name.trim().slice(0, 100) : null;
  try {
    const info = db.prepare('UPDATE agents SET name = ? WHERE id = ?').run(trimmed || null, req.params.id);
    if (info.changes === 0) return res.status(404).json({ error: 'Agent not found' });
    io.emit('dashboard:agents_updated');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to rename agent' });
  }
});

app.delete('/api/agents/:id', strictLimiter, requireAdmin, (req, res) => {
  const { id } = req.params;
  try {
    const deleteHistory = db.prepare('DELETE FROM backup_history WHERE job_id IN (SELECT id FROM backup_jobs WHERE agent_id = ?)');
    const deleteJobs = db.prepare('DELETE FROM backup_jobs WHERE agent_id = ?');
    const deleteStatusHistory = db.prepare('DELETE FROM agent_status_history WHERE agent_id = ?');
    const deleteDowntimeEvents = db.prepare('DELETE FROM agent_downtime_events WHERE agent_id = ?');
    const deleteAgent = db.prepare('DELETE FROM agents WHERE id = ?');

    const transaction = db.transaction(() => {
      deleteHistory.run(id);
      deleteJobs.run(id);
      deleteStatusHistory.run(id);
      deleteDowntimeEvents.run(id);
      deleteAgent.run(id);
    });

    transaction();
    io.emit('dashboard:agents_updated');
    res.json({ success: true, message: 'Agent deleted successfully.' });
  } catch (err) {
    console.error('Error deleting agent:', err);
    res.status(500).json({ error: 'Failed to delete agent.' });
  }
});

app.get('/api/agents/:id/status-history', (req, res) => {
  try {
    const sh = db.prepare(`
      SELECT hour_bucket, status FROM agent_status_history
      WHERE agent_id = ?
      ORDER BY hour_bucket DESC LIMIT 24
    `).all(req.params.id);
    res.json(sh.reverse());
  } catch (_) {
    res.status(500).json({ error: 'Failed to fetch status history' });
  }
});

app.get('/api/downtime', (req, res) => {
  try {
    const events = db.prepare(`
      SELECT e.*, a.name as agent_name, a.hostname as agent_hostname
      FROM agent_downtime_events e
      JOIN agents a ON e.agent_id = a.id
      ORDER BY e.start_time DESC LIMIT 20
    `).all();
    res.json(events);
  } catch (_) {
    res.status(500).json({ error: 'Failed to fetch downtime events' });
  }
});

app.get('/api/agents/:id/history', (req, res) => {
  const rawHistory = db.prepare(`
    SELECT h.*, j.name as job_name, j.backup_type, j.source_paths, j.exclude_paths
    FROM backup_history h
    JOIN backup_jobs j ON h.job_id = j.id
    WHERE j.agent_id = ?
    ORDER BY h.start_time DESC LIMIT 50
  `).all(req.params.id);
  res.json(rawHistory.map(redactHistoryRow));
});

app.get('/api/agents/:id/jobs', (req, res) => {
  if (req.isAgent && req.agentId !== req.params.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const jobs = db.prepare(`
    SELECT j.*, d.type as dest_type, d.config as dest_config
    FROM backup_jobs j
    LEFT JOIN destinations d ON j.destination_id = d.id
    WHERE j.agent_id = ?
  `).all(req.params.id);

  const tzRow = db.prepare("SELECT value FROM settings WHERE key = 'timezone'").get();
  const tz = tzRow ? tzRow.value : 'UTC';

  // Only authenticated agents need decrypted destination credentials and DB passwords
  if (req.isAgent) {
    const parsedJobs = jobs.map((j) => ({
      ...j,
      dest_config: j.dest_config ? decrypt(j.dest_config) : null,
      source_paths: decryptJobSourcePathsForAgent(j.backup_type, j.source_paths),
    }));
    return res.json({ jobs: parsedJobs, timezone: tz });
  }

  const sanitizedJobs = jobs.map(({ dest_config, ...rest }) => ({
    ...rest,
    source_paths: redactDbJobSourcePaths(rest.backup_type, rest.source_paths),
  }));
  return res.json({ jobs: sanitizedJobs, timezone: tz });
});

app.put('/api/agents/:id/restore', strictLimiter, requireAdmin, (req, res) => {
  const { history_id, target_paths, restore_dir, db_config } = req.body || {};

  if (typeof history_id !== 'string' || !history_id.trim()) {
    return res.status(400).json({ error: 'history_id is required' });
  }

  if (restore_dir !== undefined && restore_dir !== null && restore_dir !== '') {
    if (
      typeof restore_dir !== 'string' ||
      restore_dir.includes('\0') ||
      !restore_dir.startsWith('/') ||
      restore_dir.split(/[\\/]/).includes('..')
    ) {
      return res.status(400).json({ error: 'restore_dir must be a safe absolute path without ".."' });
    }
  }

  const safeTargetPaths = [];
  if (target_paths !== undefined && target_paths !== null) {
    if (!Array.isArray(target_paths)) {
      return res.status(400).json({ error: 'target_paths must be an array of strings' });
    }
    for (const p of target_paths) {
      if (
        typeof p !== 'string' ||
        !p.trim() ||
        p.includes('\0') ||
        p.startsWith('/') ||
        p.split(/[\\/]/).includes('..')
      ) {
        return res.status(400).json({ error: 'Each target_path must be a safe relative archive path' });
      }
      safeTargetPaths.push(p.trim());
    }
  }

  const history = db.prepare('SELECT job_id, archive_name FROM backup_history WHERE id = ?').get(history_id);
  if (!history || !isSafeArchiveName(history.archive_name)) {
    return res.status(400).json({ error: 'Backup history record not found or has no valid archive name.' });
  }

  const job = db.prepare('SELECT agent_id, destination_id, backup_type, source_paths FROM backup_jobs WHERE id = ?').get(history.job_id);
  if (!job || job.agent_id !== req.params.id) {
    return res.status(400).json({ error: 'Job does not belong to this agent.' });
  }

  const destination = db.prepare('SELECT type, config FROM destinations WHERE id = ?').get(job.destination_id);
  if (!destination) {
    return res.status(400).json({ error: 'Destination not found.' });
  }

  const isDb = job.backup_type === 'mysql' || job.backup_type === 'postgres';
  let finalSourcePaths = decryptJobSourcePathsForAgent(job.backup_type, job.source_paths);
  if (isDb && db_config !== undefined) {
    try {
      const normalized = normalizeDbConfigInput(db_config, job.backup_type, job.source_paths);
      finalSourcePaths = decryptJobSourcePathsForAgent(job.backup_type, JSON.stringify(normalized));
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  const restore_id = `rest-${crypto.randomUUID()}`;
  const triggerSocketId = typeof req.headers['x-socket-id'] === 'string' ? req.headers['x-socket-id'] : null;

  activeRestores.set(restore_id, {
    agentId: req.params.id,
    triggerSocketId,
  });

  io.to(`agent_${req.params.id}`).emit('agent:trigger_restore', {
    restore_id,
    history_id,
    archive_name: history.archive_name,
    backup_type: job.backup_type,
    source_paths: finalSourcePaths,
    dest_type: destination.type,
    dest_config: decrypt(destination.config),
    target_paths: safeTargetPaths,
    restore_dir: restore_dir && restore_dir.trim() !== '' ? restore_dir.trim() : '/',
  });

  res.json({ success: true, restore_id });
});

app.post('/api/jobs', strictLimiter, requireAdmin, (req, res) => {
  const { id, agent_id, name, source_paths, exclude_paths, destination_id, backup_type, cron_schedule, retention_days } = req.body || {};

  if (!name || !agent_id || !destination_id || !cron_schedule || !source_paths) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  if (typeof name !== 'string' || !/^[a-zA-Z0-9 _.-]{1,64}$/.test(name.trim()) || name.includes('..')) {
    return res.status(400).json({ error: 'Job name must be 1-64 safe characters (alphanumeric, spaces, hyphens, underscores, dots).' });
  }

  const normalizedBackupType = backup_type || 'full';
  if (!ALLOWED_JOB_TYPES.has(normalizedBackupType)) {
    return res.status(400).json({ error: 'backup_type must be full, incremental, mysql, or postgres' });
  }

  if (!isValidCronExpression(cron_schedule)) {
    return res.status(400).json({ error: 'Invalid cron_schedule format' });
  }

  const retentionInt = retention_days !== undefined && retention_days !== '' ? Number(retention_days) : 0;
  if (!Number.isInteger(retentionInt) || retentionInt < 0 || retentionInt > 36500) {
    return res.status(400).json({ error: 'retention_days must be an integer between 0 and 36500' });
  }

  const agent = db.prepare('SELECT id FROM agents WHERE id = ?').get(agent_id);
  if (!agent) return res.status(400).json({ error: 'Agent not found' });

  const dest = db.prepare('SELECT id FROM destinations WHERE id = ?').get(destination_id);
  if (!dest) return res.status(400).json({ error: 'Destination not found' });

  const jobId = typeof id === 'string' && /^job_[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : `job_${crypto.randomUUID()}`;
  const existingJob = db.prepare('SELECT source_paths FROM backup_jobs WHERE id = ?').get(jobId);

  let serializedSources;
  if (normalizedBackupType === 'mysql' || normalizedBackupType === 'postgres') {
    try {
      const encryptedDbConf = normalizeDbConfigInput(
        source_paths,
        normalizedBackupType,
        existingJob ? existingJob.source_paths : null
      );
      serializedSources = JSON.stringify(encryptedDbConf);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  } else {
    if (
      !Array.isArray(source_paths) ||
      source_paths.length === 0 ||
      !source_paths.every((p) => typeof p === 'string' && p.trim().length > 0 && !p.includes('\0') && !/[\r\n]/.test(p))
    ) {
      return res.status(400).json({ error: 'source_paths must be a non-empty array of valid path strings' });
    }
    serializedSources = JSON.stringify(source_paths.map((p) => p.trim()));
  }

  let serializedExcludes = '[]';
  if (exclude_paths !== undefined && exclude_paths !== null) {
    if (!Array.isArray(exclude_paths)) {
      return res.status(400).json({ error: 'exclude_paths must be an array of strings' });
    }
    const cleanExcludes = [];
    for (const p of exclude_paths) {
      if (typeof p !== 'string' || p.includes('\0') || /[\r\n]/.test(p)) {
        return res.status(400).json({ error: 'exclude_paths contains invalid path characters' });
      }
      if (p.trim()) cleanExcludes.push(p.trim());
    }
    serializedExcludes = JSON.stringify(cleanExcludes);
  }

  try {
    db.prepare(`
      INSERT OR REPLACE INTO backup_jobs (id, agent_id, name, source_paths, exclude_paths, destination_id, backup_type, cron_schedule, retention_days)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      jobId,
      agent_id,
      name.trim(),
      serializedSources,
      serializedExcludes,
      destination_id,
      normalizedBackupType,
      cron_schedule.trim(),
      retentionInt
    );

    io.to(`agent_${agent_id}`).emit('agent:reload_jobs');
    res.status(201).json({ success: true, id: jobId });
  } catch (err) {
    res.status(400).json({ error: 'Failed to save job' });
  }
});

app.delete('/api/jobs/:id', strictLimiter, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const job = db.prepare('SELECT agent_id FROM backup_jobs WHERE id = ?').get(id);
    if (job) {
      db.prepare('DELETE FROM backup_jobs WHERE id = ?').run(id);
      io.to(`agent_${job.agent_id}`).emit('agent:reload_jobs');
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete job' });
  }
});

app.post('/api/jobs/:id/run', strictLimiter, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const job = db.prepare('SELECT agent_id FROM backup_jobs WHERE id = ?').get(id);
    if (job) {
      io.to(`agent_${job.agent_id}`).emit('agent:trigger_job', id);
      res.json({ success: true, message: 'Backup triggered successfully' });
    } else {
      res.status(404).json({ error: 'Job not found' });
    }
  } catch (err) {
    res.status(500).json({ error: 'Failed to trigger job' });
  }
});

app.get('/api/history', (req, res) => {
  const rawHistory = db.prepare(`
    SELECT h.*, j.name as job_name, j.backup_type, j.source_paths, j.exclude_paths, a.hostname as agent_hostname
    FROM backup_history h
    JOIN backup_jobs j ON h.job_id = j.id
    JOIN agents a ON j.agent_id = a.id
    ORDER BY h.start_time DESC LIMIT 50
  `).all();
  res.json(rawHistory.map(redactHistoryRow));
});

// ── Destinations APIs ─────────────────────────────────────────────────────────

app.get('/api/destinations', (req, res) => {
  res.json(getRedactedDestinations());
});

app.post('/api/destinations', strictLimiter, requireAdmin, (req, res) => {
  const { id, name, type, config } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 64) {
    return res.status(400).json({ error: 'Destination name must be 1-64 characters' });
  }

  let sanitizedConfig;
  try {
    sanitizedConfig = normalizeDestinationConfig(type, config);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const destId = typeof id === 'string' && /^dest_[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : `dest_${crypto.randomUUID()}`;
  try {
    db.prepare('INSERT INTO destinations (id, name, type, config) VALUES (?, ?, ?, ?)')
      .run(destId, name.trim(), type, encrypt(JSON.stringify(sanitizedConfig)));
    res.status(201).json({ success: true, id: destId });
  } catch (err) {
    res.status(400).json({ error: 'Destination ID already exists or invalid data' });
  }
});

app.put('/api/destinations/:id', strictLimiter, requireAdmin, (req, res) => {
  const { id } = req.params;
  const { name, type, config } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 64) {
    return res.status(400).json({ error: 'Destination name must be 1-64 characters' });
  }

  const existing = db.prepare('SELECT id, type, config FROM destinations WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: 'Destination not found' });
  }

  let sanitizedConfig;
  try {
    sanitizedConfig = normalizeDestinationConfig(
      type,
      config,
      existing.type === type ? existing.config : null
    );
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  try {
    db.prepare(`
      UPDATE destinations
      SET name = ?, type = ?, config = ?, health_status = 'unknown', health_error = '', last_health_check = NULL
      WHERE id = ?
    `).run(name.trim(), type, encrypt(JSON.stringify(sanitizedConfig)), id);

    const linkedAgents = db.prepare('SELECT DISTINCT agent_id FROM backup_jobs WHERE destination_id = ?').all(id);
    for (const row of linkedAgents) {
      io.to(`agent_${row.agent_id}`).emit('agent:reload_jobs');
    }

    res.json({ success: true, id });
  } catch (err) {
    console.error('Error updating destination:', err);
    res.status(500).json({ error: 'Failed to update destination.' });
  }
});

app.post('/api/destinations/check-health', strictLimiter, requireAdmin, async (req, res) => {
  try {
    const summary = await runDestinationHealthCheck();
    res.json({ success: true, ...summary });
  } catch (err) {
    console.error('Error running destination health check:', err);
    res.status(500).json({ error: 'Failed to run destination health check.' });
  }
});

app.delete('/api/destinations/:id', strictLimiter, requireAdmin, (req, res) => {
  const { id } = req.params;
  try {
    const inUse = db.prepare('SELECT COUNT(*) as count FROM backup_jobs WHERE destination_id = ?').get(id).count;
    if (inUse > 0) {
      return res.status(400).json({ error: 'Cannot delete destination because it is currently in use by active backup jobs.' });
    }
    db.prepare('DELETE FROM destinations WHERE id = ?').run(id);
    res.json({ success: true, message: 'Destination deleted successfully.' });
  } catch (err) {
    console.error('Error deleting destination:', err);
    res.status(500).json({ error: 'Failed to delete destination.' });
  }
});

app.post('/api/destinations/verify', strictLimiter, requireAdmin, async (req, res) => {
  const { id, type, config } = req.body || {};
  const existing = typeof id === 'string' && id
    ? db.prepare('SELECT type, config FROM destinations WHERE id = ?').get(id)
    : null;

  let normalized;
  try {
    normalized = normalizeDestinationConfig(
      type,
      config,
      existing && existing.type === type ? existing.config : null
    );
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }

  try {
    await probeDestinationConnection(type, normalized);
    return res.json({ success: true });
  } catch (err) {
    const safeMsg = sanitizeDestinationError(err, normalized);
    console.error(`[${type.toUpperCase()} Verify Error]`, safeMsg);
    if (safeMsg.includes('not allowed') || safeMsg.includes('restricted')) {
      return res.status(400).json({ success: false, error: safeMsg });
    }
    return res.status(400).json({
      success: false,
      error: type === 's3'
        ? 'Could not connect to S3. Check your credentials, region, endpoint, and bucket name.'
        : `Could not connect to ${type.toUpperCase()} destination: ${safeMsg}`,
    });
  }
});

// ── Dynamic Agent Installer & Bundles ─────────────────────────────────────────

app.get('/api/install.sh', strictLimiter, (req, res) => {
  const configuredDomain = getSetting('domain') || process.env.DOMAIN || 'localhost';
  const configuredPort = process.env.PORT || '4000';
  const serverUrl = configuredDomain === 'localhost'
    ? `http://localhost:${configuredPort}`
    : `https://${configuredDomain}`;

  const installScript = `#!/bin/bash
set -euo pipefail
# AegisSight Agent Install Script v0.8.1
if [ -z "\${AGENT_ID:-}" ] || [ -z "\${AGENT_TOKEN:-}" ]; then
  echo "Error: AGENT_ID and AGENT_TOKEN must be set as environment variables."
  exit 1
fi

if ! [[ "$AGENT_ID" =~ ^[a-zA-Z0-9_-]{1,64}$ ]]; then
  echo "Error: AGENT_ID contains invalid characters."
  exit 1
fi

echo "Installing AegisSight Agent: $AGENT_ID"
mkdir -p /opt/aegissight-agent
chmod 700 /opt/aegissight-agent
cd /opt/aegissight-agent

echo "Setting up Node.js environment..."
cat > package.json <<'PKGJSON'
{
  "name": "aegissight-agent",
  "version": "1.0.0",
  "private": true,
  "dependencies": {
    "@aws-sdk/client-s3": "^3.1035.0",
    "@aws-sdk/lib-storage": "^3.1035.0",
    "axios": "^1.20.0",
    "basic-ftp": "^6.2.4",
    "dotenv": "^17.4.1",
    "node-cron": "^4.2.1",
    "socket.io-client": "^4.8.3",
    "ssh2-sftp-client": "^12.1.1"
  },
  "overrides": {
    "fast-xml-parser": ">=5.12.1",
    "ws": ">=8.22.3"
  }
}
PKGJSON
npm install --omit=dev --no-fund > /dev/null

echo "Downloading agent scripts..."
curl -fsSL -H "Authorization: Bearer $AGENT_TOKEN" "\${AEGISSIGHT_URL:-${serverUrl}}/api/agent-bundle.js?agent_id=$AGENT_ID" -o agent.js
curl -fsSL -H "Authorization: Bearer $AGENT_TOKEN" "\${AEGISSIGHT_URL:-${serverUrl}}/api/backup-bundle.js?agent_id=$AGENT_ID" -o backup.js

echo "Creating .env..."
(
  umask 077
  printf 'AEGISSIGHT_URL=%s\\nAGENT_ID=%s\\nAGENT_TOKEN=%s\\n' "\${AEGISSIGHT_URL:-${serverUrl}}" "$AGENT_ID" "$AGENT_TOKEN" > .env
)
chmod 600 .env

NODE_PATH=$(command -v node || echo "/usr/bin/node")

if [ "$EUID" -ne 0 ]; then
  echo "Warning: Not running as root. Skipping Systemd service registration."
  echo "Install complete! Run locally with: node /opt/aegissight-agent/agent.js"
elif ! command -v systemctl &>/dev/null; then
  echo "Warning: systemctl not found. Skipping Systemd service registration."
  echo "Install complete! Run locally with: node /opt/aegissight-agent/agent.js"
else
  echo "Registering Systemd service (aegissight-agent.service)..."
  cat > /etc/systemd/system/aegissight-agent.service <<EOF
[Unit]
Description=AegisSight Backup Agent
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/aegissight-agent
ExecStart=$NODE_PATH /opt/aegissight-agent/agent.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable aegissight-agent
  systemctl restart aegissight-agent
  echo "✓ AegisSight Agent registered and started successfully as a Systemd service!"
  echo "To view status: systemctl status aegissight-agent"
fi
`;
  res.setHeader('Content-Type', 'text/x-shellscript');
  res.send(installScript);
});

app.get('/api/agent-bundle.js', (req, res) => {
  const agentPath = fs.existsSync(path.join(__dirname, 'agent-app/agent.js'))
    ? path.join(__dirname, 'agent-app/agent.js')
    : path.join(__dirname, '../../agent-app/agent.js');
  res.setHeader('Content-Type', 'application/javascript');
  res.send(fs.readFileSync(agentPath, 'utf8'));
});

app.get('/api/backup-bundle.js', (req, res) => {
  const backupPath = fs.existsSync(path.join(__dirname, 'agent-app/backup.js'))
    ? path.join(__dirname, 'agent-app/backup.js')
    : path.join(__dirname, '../../agent-app/backup.js');
  res.setHeader('Content-Type', 'application/javascript');
  res.send(fs.readFileSync(backupPath, 'utf8'));
});

// ── Agent Lifecycle, History & Retention Helpers ──────────────────────────────

function logAgentStatus(agentId, status) {
  try {
    const hourBucket = new Date().toISOString().slice(0, 13) + ':00:00';
    const existing = db.prepare('SELECT status FROM agent_status_history WHERE agent_id = ? AND hour_bucket = ?').get(agentId, hourBucket);
    if (!existing) {
      db.prepare('INSERT INTO agent_status_history (agent_id, hour_bucket, status) VALUES (?, ?, ?)').run(agentId, hourBucket, status);
    } else if (status === 'offline' && existing.status === 'online') {
      db.prepare('UPDATE agent_status_history SET status = ? WHERE agent_id = ? AND hour_bucket = ?').run(status, agentId, hourBucket);
    }
  } catch (err) {
    console.error('Error logging agent status history:', err);
  }
}

const parsedGraceMs = Number.parseInt(process.env.OFFLINE_GRACE_MS ?? '', 10);
const OFFLINE_GRACE_MS = Number.isFinite(parsedGraceMs) && parsedGraceMs >= 0 ? parsedGraceMs : 25000;
const pendingOfflineTimers = new Map();

function clearPendingOffline(agentId) {
  const timer = pendingOfflineTimers.get(agentId);
  if (timer) {
    clearTimeout(timer);
    pendingOfflineTimers.delete(agentId);
  }
}

function formatOutageDuration(startTimeUtc) {
  if (!startTimeUtc) return 'unknown duration';
  const startMs = Date.parse(`${startTimeUtc}Z`);
  if (!Number.isFinite(startMs)) return 'unknown duration';
  const diffSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ${diffSec % 60}s`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

function notifyJobOutcome(status, jobId, jobName, hostname, safeArchive, safeFileSize, safeLogs) {
  if (status === 'success') {
    const sizeText = safeFileSize ? `${(safeFileSize / 1024 / 1024).toFixed(2)} MB` : 'N/A';
    sendNotification(
      `Backup Job Succeeded: ${jobName}`,
      `Backup job "${jobName}" completed successfully on agent "${hostname}".\nArchive: ${safeArchive || 'N/A'} (${sizeText}).`,
      { eventType: 'backup_success' }
    );
    cleanupExpiredBackups(jobId);
  } else if (status === 'failed') {
    sendNotification(
      `Backup Job FAILED: ${jobName}`,
      `Backup job "${jobName}" failed on agent "${hostname}".\nLogs:\n${safeLogs || 'No log details available.'}`,
      { eventType: 'backup_failed' }
    );
  }
}

function markAgentOffline(agentId, logMessage, notifySubject, notifyBody) {
  clearPendingOffline(agentId);
  const current = db.prepare('SELECT status FROM agents WHERE id = ?').get(agentId);
  if (!current || current.status !== 'online') {
    return false;
  }
  recordDowntimeEvent(agentId, 'offline');
  db.prepare("UPDATE agents SET status = 'offline' WHERE id = ?").run(agentId);
  logAgentStatus(agentId, 'offline');
  if (logMessage) {
    console.log(logMessage);
  }
  io.emit('dashboard:agents_updated');
  sendNotification(notifySubject, notifyBody, { eventType: 'downtime' });
  return true;
}

function recordDowntimeEvent(agentId, newStatus) {
  try {
    const current = db.prepare('SELECT status, hostname FROM agents WHERE id = ?').get(agentId);
    if (!current) return;

    if (current.status === 'online' && newStatus === 'offline') {
      const openEvent = db.prepare('SELECT id FROM agent_downtime_events WHERE agent_id = ? AND end_time IS NULL').get(agentId);
      if (!openEvent) {
        db.prepare('INSERT INTO agent_downtime_events (agent_id, start_time) VALUES (?, CURRENT_TIMESTAMP)').run(agentId);
      }
    } else if (current.status === 'offline' && newStatus === 'online') {
      const openEvent = db.prepare(
        'SELECT id, start_time FROM agent_downtime_events WHERE agent_id = ? AND end_time IS NULL ORDER BY id DESC LIMIT 1'
      ).get(agentId);
      if (openEvent) {
        db.prepare('UPDATE agent_downtime_events SET end_time = CURRENT_TIMESTAMP WHERE agent_id = ? AND end_time IS NULL').run(agentId);
        const hostname = current.hostname || agentId;
        const durationText = formatOutageDuration(openEvent.start_time);
        sendNotification(
          `Agent Server Recovered: ${hostname}`,
          `Agent "${hostname}" (${agentId}) is back online after ${durationText} of downtime.`,
          { eventType: 'downtime' }
        );
      }
    }
  } catch (err) {
    console.error('Error recording downtime event:', err);
  }
}

function cleanupExpiredBackups(jobId) {
  try {
    const job = db.prepare('SELECT agent_id, retention_days, destination_id FROM backup_jobs WHERE id = ?').get(jobId);
    if (!job || !job.retention_days || job.retention_days <= 0) return;

    const expired = db.prepare(`
      SELECT h.id, h.archive_name
      FROM backup_history h
      WHERE h.job_id = ? AND h.status = 'success' AND h.archive_name IS NOT NULL
        AND datetime(h.start_time) < datetime('now', '-' || ? || ' days')
    `).all(jobId, job.retention_days);

    if (expired.length === 0) return;

    console.log(`Found ${expired.length} expired backups for job ${jobId} to clean up (Retention: ${job.retention_days} days).`);
    const destination = db.prepare('SELECT type, config FROM destinations WHERE id = ?').get(job.destination_id);

    expired.forEach((item) => {
      if (destination && isSafeArchiveName(item.archive_name)) {
        io.to(`agent_${job.agent_id}`).emit('agent:delete_archive', {
          archive_name: item.archive_name,
          dest_type: destination.type,
          dest_config: decrypt(destination.config),
        });
      }
      db.prepare('DELETE FROM backup_history WHERE id = ?').run(item.id);
      console.log(`Cleaned up expired backup history record: ${item.id} / ${item.archive_name}`);
    });
  } catch (err) {
    console.error('Error during expired backups cleanup:', err);
  }
}

// ── WebSocket Authentication & Events ─────────────────────────────────────────

io.use((socket, next) => {
  let sessionId;
  if (socket.request.headers.cookie) {
    const cookies = cookie.parse(socket.request.headers.cookie);
    sessionId = cookies.aegissight_session;
  }

  if (sessionId && typeof sessionId === 'string') {
    const session = db.prepare(
      "SELECT user_id FROM sessions WHERE id = ? AND created_at > datetime('now', '-24 hours')"
    ).get(sessionId);
    if (session) {
      const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(session.user_id);
      if (user) {
        socket.isDashboard = true;
        socket.userId = user.id;
        socket.userRole = user.role;
        return next();
      }
    }
  }

  const token = socket.handshake.auth?.token;
  const agentId = socket.handshake.auth?.agent_id;

  if (typeof agentId === 'string' && typeof token === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(agentId)) {
    const agent = db.prepare('SELECT token_hash FROM agents WHERE id = ?').get(agentId);
    if (agent && agent.token_hash && verifyAgentToken(token, agent.token_hash)) {
      socket.isAgent = true;
      socket.agentId = agentId;
      return next();
    }
  }

  next(new Error('Authentication error'));
});

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id, socket.isAgent ? `(Agent: ${socket.agentId})` : '(Dashboard)');

  if (socket.isAgent && socket.agentId) {
    socket.join(`agent_${socket.agentId}`);
    clearPendingOffline(socket.agentId);
  }

  socket.on('agent:register', (data) => {
    if (!socket.isAgent || !isPlainObject(data) || data.id !== socket.agentId) return;

    const payload = {
      id: socket.agentId,
      hostname: typeof data.hostname === 'string' ? data.hostname.slice(0, 255) : 'unknown',
      ip_address: typeof data.ip_address === 'string' ? data.ip_address.slice(0, 64) : 'unknown',
      platform: typeof data.platform === 'string' ? data.platform.slice(0, 64) : 'unknown',
    };

    const stmt = db.prepare(`
      INSERT INTO agents (id, hostname, ip_address, platform, status, last_seen)
      VALUES (@id, @hostname, @ip_address, @platform, 'online', CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        status = 'online',
        hostname = @hostname,
        ip_address = @ip_address,
        platform = @platform,
        last_seen = CURRENT_TIMESTAMP
    `);

    try {
      clearPendingOffline(payload.id);
      recordDowntimeEvent(payload.id, 'online');
      stmt.run(payload);
      logAgentStatus(payload.id, 'online');
      console.log(`Agent ${payload.hostname} (${payload.id}) registered/heartbeat.`);
      io.emit('dashboard:agents_updated');
    } catch (err) {
      console.error('Error registering agent:', err);
    }
  });

  socket.on('agent:telemetry', (data) => {
    if (!socket.isAgent || !isPlainObject(data) || data.id !== socket.agentId) return;

    const payload = {
      id: socket.agentId,
      cpu_load: data.cpu_load !== undefined && data.cpu_load !== null ? String(data.cpu_load).slice(0, 32) : null,
      ram_usage: data.ram_usage !== undefined && data.ram_usage !== null ? String(data.ram_usage).slice(0, 32) : null,
      uptime: Number.isFinite(Number(data.uptime)) ? Math.floor(Number(data.uptime)) : null,
    };

    try {
      clearPendingOffline(payload.id);
      const current = db.prepare('SELECT status, hostname FROM agents WHERE id = ?').get(payload.id);
      if (current && current.status !== 'online') {
        recordDowntimeEvent(payload.id, 'online');
        db.prepare("UPDATE agents SET status = 'online' WHERE id = ?").run(payload.id);
      }

      db.prepare(`
        UPDATE agents SET
          cpu_load = @cpu_load,
          ram_usage = @ram_usage,
          uptime = @uptime,
          last_seen = CURRENT_TIMESTAMP
        WHERE id = @id
      `).run(payload);

      logAgentStatus(payload.id, 'online');
      io.emit('dashboard:agents_updated');

      const hostname = current?.hostname || payload.id;
      checkTelemetryAlerts(payload.id, hostname, payload.cpu_load, payload.ram_usage);
    } catch (err) {
      console.error('Error updating agent telemetry:', err);
    }
  });

  socket.on('agent:job_status', (data) => {
    if (!socket.isAgent || !isPlainObject(data)) return;

    const { history_id, job_id, status, progress, file_size, logs, archive_name } = data;
    if (typeof history_id !== 'string' || !history_id || history_id.length > 128) return;
    if (typeof job_id !== 'string' || !job_id || job_id.length > 128) return;
    if (!['running', 'success', 'failed'].includes(status)) return;

    const job = db.prepare('SELECT agent_id, name FROM backup_jobs WHERE id = ?').get(job_id);
    if (!job || job.agent_id !== socket.agentId) return;

    const safeProgress = Number.isFinite(Number(progress)) ? Math.max(0, Math.min(100, Math.round(Number(progress)))) : 0;
    const safeFileSize = Number.isFinite(Number(file_size)) ? Math.max(0, Math.floor(Number(file_size))) : null;
    const safeLogs = typeof logs === 'string' ? logs.slice(0, 4000) : '';
    const safeArchive = isSafeArchiveName(archive_name) ? archive_name : null;

    try {
      const exists = db.prepare('SELECT id, job_id, status FROM backup_history WHERE id = ?').get(history_id);
      const agent = db.prepare('SELECT hostname FROM agents WHERE id = ?').get(socket.agentId);
      const hostname = agent ? agent.hostname : socket.agentId;

      if (!exists) {
        db.prepare(`
          INSERT INTO backup_history (id, job_id, status, progress, file_size, logs, archive_name)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(history_id, job_id, status, safeProgress, safeFileSize, safeLogs, safeArchive);

        if (status === 'running') {
          sendNotification(
            `Backup Job Started: ${job.name}`,
            `Backup job "${job.name}" has started running on agent "${hostname}".`,
            { eventType: 'backup_started' }
          );
        } else {
          notifyJobOutcome(status, job_id, job.name, hostname, safeArchive, safeFileSize, safeLogs);
        }
      } else {
        if (exists.job_id !== job_id) {
          console.warn(`[Security] Agent ${socket.agentId} attempted cross-job history update for ${history_id}`);
          return;
        }
        let query = 'UPDATE backup_history SET status = ?, progress = ?, logs = ?';
        const params = [status, safeProgress, safeLogs];
        if (status === 'success' || status === 'failed') {
          query += ', end_time = CURRENT_TIMESTAMP';
        }
        if (safeFileSize !== null) {
          query += ', file_size = ?';
          params.push(safeFileSize);
        }
        if (safeArchive) {
          query += ', archive_name = ?';
          params.push(safeArchive);
        }
        query += ' WHERE id = ? AND job_id = ?';
        params.push(history_id, job_id);
        db.prepare(query).run(...params);

        if (exists.status === 'running') {
          notifyJobOutcome(status, job_id, job.name, hostname, safeArchive, safeFileSize, safeLogs);
        }
      }

      io.emit('dashboard:history_updated', {
        history_id,
        job_id,
        status,
        progress: safeProgress,
        file_size: safeFileSize,
        logs: safeLogs,
        archive_name: safeArchive,
      });
    } catch (err) {
      console.error('Error recording job status:', err);
    }
  });

  socket.on('agent:restore_status', (data) => {
    if (!socket.isAgent || !isPlainObject(data)) {
      console.warn(`[Security] Unauthorized or malformed restore status update attempt from socket ${socket.id}`);
      return;
    }

    if (typeof data.restore_id !== 'string') return;
    const restoreInfo = activeRestores.get(data.restore_id);
    if (!restoreInfo) {
      console.warn(`[Security] Unknown restore_id ${data.restore_id} reported by agent ${socket.agentId}`);
      return;
    }

    if (restoreInfo.agentId !== socket.agentId) {
      console.warn(`[Security] Cross-agent restore_status forgery attempted by ${socket.agentId} for restore ${data.restore_id}`);
      return;
    }

    const sanitizedPayload = {
      restore_id: data.restore_id,
      status: ['running', 'success', 'failed'].includes(data.status) ? data.status : 'running',
      progress: Number.isFinite(Number(data.progress)) ? Math.max(0, Math.min(100, Math.round(Number(data.progress)))) : 0,
      logs: typeof data.logs === 'string' ? data.logs.slice(0, 4000) : '',
    };

    const { triggerSocketId } = restoreInfo;
    if (triggerSocketId) {
      io.to(triggerSocketId).emit('dashboard:restore_status', sanitizedPayload);
    } else {
      for (const [, sock] of io.sockets.sockets) {
        if (sock.isDashboard) sock.emit('dashboard:restore_status', sanitizedPayload);
      }
    }

    if (sanitizedPayload.status === 'success' || sanitizedPayload.status === 'failed') {
      activeRestores.delete(data.restore_id);
    }
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    if (socket.isAgent && socket.agentId) {
      const agentId = socket.agentId;
      const activeRoom = io.sockets.adapter.rooms.get(`agent_${agentId}`);
      if (activeRoom && activeRoom.size > 0) {
        clearPendingOffline(agentId);
        return;
      }

      clearPendingOffline(agentId);
      const timer = setTimeout(() => {
        if (pendingOfflineTimers.get(agentId) !== timer) return;
        pendingOfflineTimers.delete(agentId);

        const currentRoom = io.sockets.adapter.rooms.get(`agent_${agentId}`);
        if (currentRoom && currentRoom.size > 0) return;

        try {
          const agent = db.prepare('SELECT hostname FROM agents WHERE id = ?').get(agentId);
          const hostname = agent ? agent.hostname : agentId;
          markAgentOffline(
            agentId,
            `Agent ${hostname} (${agentId}) remained offline after ${OFFLINE_GRACE_MS}ms grace period, marking offline.`,
            `Agent Server Offline: ${hostname}`,
            `The server connection for agent "${hostname}" (${agentId}) was lost.`
          );
        } catch (err) {
          console.error('Error marking agent offline:', err);
        }
      }, OFFLINE_GRACE_MS);
      timer.unref();
      pendingOfflineTimers.set(agentId, timer);
    }
  });
});

// Stale agent checker: runs every 30 seconds to mark offline and notify
setInterval(() => {
  try {
    const staleAgents = db.prepare(`
      SELECT id, hostname FROM agents
      WHERE status = 'online' AND last_seen < datetime('now', '-45 seconds')
    `).all();

    for (const agent of staleAgents) {
      markAgentOffline(
        agent.id,
        `Agent ${agent.hostname} (${agent.id}) went stale, marking offline.`,
        `Agent Server Offline (Timeout): ${agent.hostname}`,
        `Agent "${agent.hostname}" (${agent.id}) has stopped responding. No heartbeats received in over 45 seconds.`
      );
    }
  } catch (err) {
    console.error('Error checking stale agents:', err);
  }
}, 30000).unref();

let destinationHealthTimer = null;
let isCheckingDestinationHealth = false;

async function runDestinationHealthCheck() {
  if (isCheckingDestinationHealth) {
    return { checked: 0, healthy: 0, unreachable: 0, skipped: true };
  }
  isCheckingDestinationHealth = true;
  let healthy = 0;
  let unreachable = 0;
  let checked = 0;

  try {
    const destinations = db.prepare('SELECT id, name, type, config, health_status FROM destinations').all();
    for (const dest of destinations) {
      checked += 1;
      let parsedConfig = {};
      try {
        const decrypted = decrypt(dest.config);
        parsedConfig = decrypted ? JSON.parse(decrypted) : {};
        await probeDestinationConnection(dest.type, parsedConfig);
        db.prepare("UPDATE destinations SET health_status = 'healthy', health_error = '', last_health_check = CURRENT_TIMESTAMP WHERE id = ?").run(dest.id);
        healthy += 1;

        if (dest.health_status === 'unreachable') {
          sendNotification(
            `Backup Destination Recovered: ${dest.name}`,
            `Storage destination "${dest.name}" (${String(dest.type).toUpperCase()}) is reachable again.`,
            { eventType: 'destination' }
          );
        }
      } catch (err) {
        const safeErr = sanitizeDestinationError(err, parsedConfig);
        db.prepare("UPDATE destinations SET health_status = 'unreachable', health_error = ?, last_health_check = CURRENT_TIMESTAMP WHERE id = ?").run(safeErr.slice(0, 500), dest.id);
        unreachable += 1;

        if (dest.health_status !== 'unreachable') {
          sendNotification(
            `Backup Destination Unreachable: ${dest.name}`,
            `Health check failed for storage destination "${dest.name}" (${String(dest.type).toUpperCase()}).\nReason: ${safeErr}`,
            { eventType: 'destination' }
          );
        }
      }
    }

    if (checked > 0) {
      io.emit('dashboard:destinations_updated');
    }
    return { checked, healthy, unreachable };
  } finally {
    isCheckingDestinationHealth = false;
  }
}

function scheduleDestinationHealthCheck() {
  if (destinationHealthTimer) {
    clearTimeout(destinationHealthTimer);
    destinationHealthTimer = null;
  }

  const parsedOverrideMs = Number.parseInt(process.env.DESTINATION_CHECK_INTERVAL_MS ?? '', 10);
  let intervalMs = 0;
  if (Number.isFinite(parsedOverrideMs) && parsedOverrideMs > 0) {
    intervalMs = parsedOverrideMs;
  } else {
    const minutes = Number.parseInt(getSetting('destination_check_interval_minutes') ?? '10', 10);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      return;
    }
    intervalMs = minutes * 60 * 1000;
  }

  destinationHealthTimer = setTimeout(async () => {
    try {
      await runDestinationHealthCheck();
    } catch (err) {
      console.error('Error during scheduled destination health check:', err);
    } finally {
      scheduleDestinationHealthCheck();
    }
  }, intervalMs);
  destinationHealthTimer.unref();
}

scheduleDestinationHealthCheck();

// Global Express error handler — avoids leaking stack traces in responses
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body' });
  }
  console.error('[Express Error]', err);
  res.status(err?.status || 500).json({ error: 'Internal server error' });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Master backend running on port ${PORT}`);
});
