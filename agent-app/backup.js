const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const stream = require("stream");

// Adapters
const { Upload } = require("@aws-sdk/lib-storage");
const { S3Client, GetObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
const ftp = require("basic-ftp");
const Client = require("ssh2-sftp-client");

function assertSafeName(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 128 ||
    path.basename(value) !== value ||
    value.includes("..") ||
    !/^[a-zA-Z0-9 _.-]+$/.test(value)
  ) {
    throw new Error(`Unsafe ${label}: ${String(value)}`);
  }
  return value.trim();
}

function validateSafeDbField(value, label, allowEmpty = false) {
  if (value === undefined || value === null || value === "") {
    if (allowEmpty) return "";
    throw new Error(`Invalid DB ${label}`);
  }
  if (typeof value !== "string") {
    throw new Error(`Invalid DB ${label}`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    if (allowEmpty) return "";
    throw new Error(`Invalid DB ${label}`);
  }
  if (trimmed.length > 128 || trimmed.startsWith("-") || /[\0\r\n\s]/.test(trimmed)) {
    throw new Error(`Unsafe DB ${label}: ${trimmed}`);
  }
  return trimmed;
}

function validateDbConfig(rawSourcePaths, backupType) {
  let dbConfig = rawSourcePaths;
  if (typeof rawSourcePaths === "string") {
    try {
      dbConfig = JSON.parse(rawSourcePaths);
    } catch (_) {
      throw new Error("Invalid database configuration JSON");
    }
  }
  if (!dbConfig || typeof dbConfig !== "object" || Array.isArray(dbConfig)) {
    throw new Error("Invalid database configuration");
  }

  const defaultPort = backupType === "mysql" ? "3306" : "5432";
  const host = validateSafeDbField(dbConfig.host || "localhost", "host");
  const portRaw = dbConfig.port !== undefined && dbConfig.port !== null && String(dbConfig.port).trim() !== ""
    ? String(dbConfig.port).trim()
    : defaultPort;
  const portNum = Number(portRaw);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error("Invalid DB port");
  }
  const user = validateSafeDbField(dbConfig.user, "user");
  const database = validateSafeDbField(dbConfig.database, "database");
  const password = typeof dbConfig.password === "string" ? dbConfig.password : "";
  if (password.includes("\0")) {
    throw new Error("Invalid DB password");
  }

  return { host, port: String(portNum), user, password, database };
}

function normalizeS3Options(config) {
  const s3Opts = {
    region: config.region || process.env.AWS_REGION || "us-east-1",
    credentials: {
      accessKeyId: config.accessKeyId || process.env.AWS_ACCESS_KEY_ID || "",
      secretAccessKey: config.secretAccessKey || process.env.AWS_SECRET_ACCESS_KEY || "",
    },
  };

  if (config.endpoint && typeof config.endpoint === "string" && config.endpoint.trim()) {
    let endpoint = config.endpoint.trim();
    if (!/^https?:\/\//i.test(endpoint)) {
      endpoint = `https://${endpoint}`;
    }
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Invalid S3 endpoint protocol");
    }
    s3Opts.endpoint = endpoint;
    s3Opts.forcePathStyle = true;
  }

  return s3Opts;
}

function buildSshHostVerifier(config, onProgress) {
  const expectedRaw = typeof config.hostFingerprint === "string" ? config.hostFingerprint.trim() : "";
  if (!expectedRaw) {
    console.warn(`[Security] SFTP hostFingerprint not configured for ${config.host}; host key verification skipped.`);
    if (onProgress) {
      onProgress({ logs: "WARNING: SFTP hostFingerprint not configured; skipping SSH host key verification.", percentage: null });
    }
    return undefined;
  }

  return (keyBuffer) => {
    try {
      const digest = crypto.createHash("sha256").update(keyBuffer).digest();
      const actualBase64 = `SHA256:${digest.toString("base64").replace(/=+$/, "")}`;
      const actualHex = digest.toString("hex");

      if (expectedRaw.startsWith("SHA256:")) {
        const a = Buffer.from(actualBase64);
        const b = Buffer.from(expectedRaw);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      }

      const normalizedExpected = expectedRaw.replace(/:/g, "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(normalizedExpected)) return false;
      return crypto.timingSafeEqual(Buffer.from(actualHex), Buffer.from(normalizedExpected));
    } catch (_) {
      return false;
    }
  };
}

function waitForChildExit(proc, name, allowedCodes = [0]) {
  return new Promise((resolve, reject) => {
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (allowedCodes.includes(code)) {
        resolve();
      } else {
        reject(new Error(`${name} exited with code ${code}`));
      }
    });
  });
}

async function performBackup(job, onProgress) {
  const { name, backup_type, dest_type, dest_config } = job;
  const safeJobName = assertSafeName(name, "job name");
  const isDb = backup_type === "mysql" || backup_type === "postgres";
  const safeBackupType = isDb
    ? backup_type
    : backup_type === "incremental"
      ? "incremental"
      : "full";

  const dateStr = new Date().toISOString().replace(/[:.]/g, "-");
  const ext = isDb ? "sql.gz" : "tar.gz";
  const archiveName = assertSafeName(`${safeJobName}-${safeBackupType}-${dateStr}.${ext}`, "archive name");
  const config = dest_config ? JSON.parse(dest_config) : {};

  if (isDb) {
    const dbConfig = validateDbConfig(job.source_paths, safeBackupType);
    onProgress({
      logs: `Starting ${safeBackupType === "mysql" ? "MySQL" : "PostgreSQL"} dump for database: ${dbConfig.database}...`,
      percentage: 10,
    });

    const env = { ...process.env };
    let dumpProc;
    if (safeBackupType === "mysql") {
      if (dbConfig.password) env.MYSQL_PWD = dbConfig.password;
      dumpProc = spawn("mysqldump", ["-h", dbConfig.host, "-P", dbConfig.port, "-u", dbConfig.user, "--", dbConfig.database], { env });
    } else {
      if (dbConfig.password) env.PGPASSWORD = dbConfig.password;
      dumpProc = spawn("pg_dump", ["-h", dbConfig.host, "-p", dbConfig.port, "-U", dbConfig.user, "-F", "p", dbConfig.database], { env });
    }

    const gzip = spawn("gzip", ["-c"]);
    dumpProc.stdout.pipe(gzip.stdin);

    dumpProc.stderr.on("data", (data) => {
      const msg = data.toString().trim();
      if (msg) onProgress({ logs: `${safeBackupType.toUpperCase()}: ${msg}`, percentage: null });
    });

    gzip.stderr.on("data", (data) => {
      const msg = data.toString().trim();
      if (msg) onProgress({ logs: `GZIP: ${msg}`, percentage: null });
    });

    const dumpDone = waitForChildExit(dumpProc, safeBackupType === "mysql" ? "mysqldump" : "pg_dump");
    const gzipDone = waitForChildExit(gzip, "gzip");
    const uploadDone = streamToDestination(gzip.stdout, dest_type, config, archiveName, onProgress).catch((err) => {
      try { dumpProc.kill(); } catch (_) {}
      try { gzip.kill(); } catch (_) {}
      throw err;
    });

    await Promise.all([dumpDone, gzipDone, uploadDone]);
    return { archiveName };
  }

  const sourcePaths = typeof job.source_paths === "string" ? JSON.parse(job.source_paths) : job.source_paths;
  if (!Array.isArray(sourcePaths) || sourcePaths.length === 0) {
    throw new Error("source_paths must be a non-empty array of strings");
  }

  const validPaths = sourcePaths
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter((p) => p.length > 0 && !p.includes("\0") && !/[\r\n]/.test(p));
  if (validPaths.length === 0) {
    throw new Error("source_paths must contain at least one valid path string");
  }

  let excludePaths = [];
  if (job.exclude_paths) {
    try {
      excludePaths = typeof job.exclude_paths === "string" ? JSON.parse(job.exclude_paths) : job.exclude_paths;
    } catch (_) {
      excludePaths = [];
    }
  }

  // Prepare tar arguments
  let tarArgs = ["-czf", "-"]; // output to stdout

  if (safeBackupType === "incremental") {
    const snapDir = path.resolve(__dirname, "snapshots");
    if (!fs.existsSync(snapDir)) fs.mkdirSync(snapDir, { recursive: true, mode: 0o700 });
    const snapFile = path.resolve(snapDir, `${safeJobName}.snar`);
    if (!snapFile.startsWith(snapDir + path.sep)) {
      throw new Error("Invalid incremental snapshot path");
    }
    tarArgs.push(`--listed-incremental=${snapFile}`);
  }

  if (Array.isArray(excludePaths)) {
    for (const ex of excludePaths) {
      if (typeof ex === "string") {
        const trimmed = ex.trim();
        if (trimmed && !trimmed.includes("\0") && !/[\r\n]/.test(trimmed)) {
          tarArgs.push(`--exclude=${trimmed}`);
        }
      }
    }
  }

  // Add -- to signify end of options to tar, preventing option injection
  tarArgs.push("--");
  tarArgs = tarArgs.concat(validPaths);

  onProgress({ logs: `Starting ${safeBackupType} tar archive process...`, percentage: 10 });
  const tarProcess = spawn("tar", tarArgs);

  tarProcess.stderr.on("data", (data) => {
    const msg = data.toString().trim();
    if (msg) onProgress({ logs: `TAR: ${msg}`, percentage: null });
  });

  // tar exits 1 sometimes for harmless file-changed warnings
  const tarDone = waitForChildExit(tarProcess, "tar", [0, 1]);
  const uploadDone = streamToDestination(tarProcess.stdout, dest_type, config, archiveName, onProgress).catch((err) => {
    try { tarProcess.kill(); } catch (_) {}
    throw err;
  });

  await Promise.all([tarDone, uploadDone]);
  return { archiveName };
}

async function streamToDestination(readableStream, type, config, filename, onProgress) {
  const safeFilename = assertSafeName(filename, "filename");

  if (type === "s3" || !type) {
    const s3 = new S3Client(normalizeS3Options(config));

    const passThrough = new stream.PassThrough();
    readableStream.pipe(passThrough);

    const upload = new Upload({
      client: s3,
      params: {
        Bucket: config.bucket || process.env.S3_BUCKET || "backups",
        Key: `backups/${safeFilename}`,
        Body: passThrough,
      },
    });

    upload.on("httpUploadProgress", (progress) => {
      const bytesMb = ((progress.loaded || 0) / (1024 * 1024)).toFixed(2);
      onProgress({ logs: `Uploading S3... ${bytesMb} MB transferred`, percentage: null });
    });

    return upload.done();
  }

  if (type === "ftp") {
    const client = new ftp.Client();
    const useTls = Boolean(config.secure);
    if (!useTls) {
      console.warn(`[Security] FTP destination ${config.host} configured without TLS.`);
      onProgress({ logs: "WARNING: Connecting via plaintext FTP without TLS.", percentage: null });
    }
    try {
      await client.access({
        host: config.host,
        user: config.user,
        password: config.password,
        secure: useTls,
      });
      onProgress({ logs: "FTP Connected. Uploading...", percentage: null });

      try { await client.ensureDir("backups"); } catch (_) {}

      await client.uploadFrom(readableStream, safeFilename);
      return true;
    } finally {
      client.close();
    }
  }

  if (type === "sftp") {
    const sftp = new Client();
    const hostVerifier = buildSshHostVerifier(config, onProgress);
    try {
      await sftp.connect({
        host: config.host,
        port: Number(config.port) || 22,
        username: config.user,
        password: config.password,
        ...(hostVerifier ? { hostVerifier } : {}),
      });
      onProgress({ logs: "SFTP Connected. Uploading...", percentage: null });

      try { await sftp.mkdir("/backups", true); } catch (_) {}

      await sftp.put(readableStream, `/backups/${safeFilename}`);
      return true;
    } finally {
      try { await sftp.end(); } catch (_) {}
    }
  }

  throw new Error(`Unsupported destination type: ${type}`);
}

async function streamFromDestination(writableStream, type, config, filename, onProgress) {
  const safeFilename = assertSafeName(filename, "archive name");

  if (type === "s3" || !type) {
    const s3 = new S3Client(normalizeS3Options(config));

    onProgress({ logs: `Connecting to S3 to download ${safeFilename}...`, percentage: 10 });
    const response = await s3.send(new GetObjectCommand({
      Bucket: config.bucket || process.env.S3_BUCKET || "backups",
      Key: `backups/${safeFilename}`,
    }));

    response.Body.pipe(writableStream);

    return new Promise((resolve, reject) => {
      writableStream.on("finish", resolve);
      writableStream.on("error", reject);
      response.Body.on("error", reject);
    });
  }

  if (type === "ftp") {
    const client = new ftp.Client();
    const useTls = Boolean(config.secure);
    if (!useTls) {
      console.warn(`[Security] FTP destination ${config.host} configured without TLS.`);
      onProgress({ logs: "WARNING: Connecting via plaintext FTP without TLS.", percentage: null });
    }
    try {
      await client.access({
        host: config.host,
        user: config.user,
        password: config.password,
        secure: useTls,
      });
      onProgress({ logs: "FTP Connected. Downloading...", percentage: null });

      await client.cd("backups");
      await client.downloadTo(writableStream, safeFilename);
      return true;
    } finally {
      client.close();
    }
  }

  if (type === "sftp") {
    const sftp = new Client();
    const hostVerifier = buildSshHostVerifier(config, onProgress);
    try {
      await sftp.connect({
        host: config.host,
        port: Number(config.port) || 22,
        username: config.user,
        password: config.password,
        ...(hostVerifier ? { hostVerifier } : {}),
      });
      onProgress({ logs: "SFTP Connected. Downloading...", percentage: null });

      await sftp.get(`/backups/${safeFilename}`, writableStream);
      return true;
    } finally {
      try { await sftp.end(); } catch (_) {}
    }
  }

  throw new Error(`Unsupported destination type: ${type}`);
}

async function performRestore(options, onProgress) {
  const { archive_name, backup_type, source_paths, dest_type, dest_config, target_paths, restore_dir } = options;
  const safeArchiveName = assertSafeName(archive_name, "archive name");
  const config = dest_config ? JSON.parse(dest_config) : {};
  const isDb = backup_type === "mysql" || backup_type === "postgres";

  if (isDb) {
    const dbConfig = validateDbConfig(source_paths, backup_type);
    onProgress({ logs: "Connecting database client to restore backup...", percentage: 10 });

    const env = { ...process.env };
    let dbProcess;
    if (backup_type === "mysql") {
      if (dbConfig.password) env.MYSQL_PWD = dbConfig.password;
      dbProcess = spawn("mysql", ["-h", dbConfig.host, "-P", dbConfig.port, "-u", dbConfig.user, "--", dbConfig.database], { env });
    } else {
      if (dbConfig.password) env.PGPASSWORD = dbConfig.password;
      dbProcess = spawn("psql", ["-h", dbConfig.host, "-p", dbConfig.port, "-U", dbConfig.user, "-d", dbConfig.database], { env });
    }

    const gunzip = spawn("gunzip", ["-c"]);
    gunzip.stdout.pipe(dbProcess.stdin);

    dbProcess.stderr.on("data", (data) => {
      const msg = data.toString().trim();
      if (msg) onProgress({ logs: `DB_RESTORE: ${msg}`, percentage: null });
    });

    gunzip.stderr.on("data", (data) => {
      const msg = data.toString().trim();
      if (msg) onProgress({ logs: `GUNZIP: ${msg}`, percentage: null });
    });

    const dbDone = waitForChildExit(dbProcess, backup_type === "mysql" ? "mysql" : "psql");
    const gunzipDone = waitForChildExit(gunzip, "gunzip");
    const downloadDone = streamFromDestination(gunzip.stdin, dest_type, config, safeArchiveName, onProgress).catch((err) => {
      try { gunzip.kill(); } catch (_) {}
      try { dbProcess.kill(); } catch (_) {}
      throw err;
    });

    await Promise.all([dbDone, gunzipDone, downloadDone]);
    return { success: true };
  }

  // Harden extraction options: do not preserve remote owner UIDs or setuid/setgid permissions
  let tarArgs = ["-xzf", "-", "--no-same-owner", "--no-same-permissions"];

  const extractDir =
    restore_dir && typeof restore_dir === "string" && restore_dir.trim() !== ""
      ? restore_dir.trim()
      : "/";

  if (!extractDir.startsWith("/") || extractDir.includes("\0") || extractDir.split(/[\\/]/).includes("..")) {
    throw new Error("Invalid restore directory path");
  }

  if (extractDir !== "/" && !fs.existsSync(extractDir)) {
    fs.mkdirSync(extractDir, { recursive: true });
  }
  tarArgs.push("-C", extractDir);

  if (target_paths && Array.isArray(target_paths) && target_paths.length > 0) {
    const validPaths = target_paths
      .map((p) => (typeof p === "string" ? p.trim() : ""))
      .filter((p) => p.length > 0);
    for (const p of validPaths) {
      if (p.includes("\0") || p.startsWith("/") || p.split(/[\\/]/).includes("..")) {
        throw new Error(`Invalid restore target path: ${p}`);
      }
    }
    if (validPaths.length > 0) {
      tarArgs.push("--");
      tarArgs = tarArgs.concat(validPaths);
    }
  }

  onProgress({ logs: `Starting extraction to ${extractDir}...`, percentage: 10 });
  const tarProcess = spawn("tar", tarArgs);

  tarProcess.stderr.on("data", (data) => {
    const msg = data.toString().trim();
    if (msg) onProgress({ logs: `TAR: ${msg}`, percentage: null });
  });

  const tarDone = waitForChildExit(tarProcess, "tar", [0, 1]);
  const downloadDone = streamFromDestination(tarProcess.stdin, dest_type, config, safeArchiveName, onProgress).catch((err) => {
    try { tarProcess.kill(); } catch (_) {}
    throw err;
  });

  await Promise.all([tarDone, downloadDone]);
  return { success: true };
}

async function deleteArchive(options) {
  const { archive_name, dest_type, dest_config } = options;
  const safeArchiveName = assertSafeName(archive_name, "archive name");
  const config = dest_config ? JSON.parse(dest_config) : {};

  if (dest_type === "s3" || !dest_type) {
    const s3 = new S3Client(normalizeS3Options(config));
    await s3.send(new DeleteObjectCommand({
      Bucket: config.bucket || process.env.S3_BUCKET || "backups",
      Key: `backups/${safeArchiveName}`,
    }));
    return;
  }

  if (dest_type === "ftp") {
    const client = new ftp.Client();
    try {
      await client.access({
        host: config.host,
        user: config.user,
        password: config.password,
        secure: Boolean(config.secure),
      });
      await client.cd("backups");
      await client.remove(safeArchiveName);
    } finally {
      client.close();
    }
    return;
  }

  if (dest_type === "sftp") {
    const sftp = new Client();
    const hostVerifier = buildSshHostVerifier(config);
    try {
      await sftp.connect({
        host: config.host,
        port: Number(config.port) || 22,
        username: config.user,
        password: config.password,
        ...(hostVerifier ? { hostVerifier } : {}),
      });
      await sftp.delete(`/backups/${safeArchiveName}`);
    } finally {
      try { await sftp.end(); } catch (_) {}
    }
    return;
  }

  throw new Error(`Unsupported destination type: ${dest_type}`);
}

module.exports = { performBackup, performRestore, deleteArchive };
