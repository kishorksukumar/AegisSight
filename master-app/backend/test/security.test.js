const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const Database = require('better-sqlite3');
const { io } = require('socket.io-client');

const backendDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(backendDir, '../..');

test('auth-util password and agent token hashing/verification', () => {
  const auth = require(path.join(backendDir, 'auth-util.js'));

  const pwHash = auth.hashPassword('Str0ngP@ss!');
  assert.equal(auth.verifyPassword('Str0ngP@ss!', pwHash), true);
  assert.equal(auth.verifyPassword('wrong', pwHash), false);
  assert.equal(auth.verifyPassword(null, pwHash), false);
  assert.equal(auth.verifyPassword('x'.repeat(1025), pwHash), false);
  assert.equal(auth.needsRehash(pwHash), false);

  const legacySalt = crypto.randomBytes(16).toString('hex');
  const legacyDigest = crypto.pbkdf2Sync('LegacyPass1', legacySalt, 1000, 64, 'sha512').toString('hex');
  const legacyHash = `${legacySalt}:${legacyDigest}`;
  assert.equal(auth.verifyPassword('LegacyPass1', legacyHash), true);
  assert.equal(auth.needsRehash(legacyHash), true);
  assert.equal(auth.verifyPassword('x', `${legacySalt}:-1:${legacyDigest}`), false);
  assert.equal(auth.verifyPassword('x', `${legacySalt}:notanumber:${legacyDigest}`), false);

  const rawAgentToken = crypto.randomBytes(32).toString('hex');
  const agentHash = auth.hashAgentToken(rawAgentToken);
  assert.ok(agentHash.startsWith('sha256:'));
  assert.equal(auth.verifyAgentToken(rawAgentToken, agentHash), true);
  assert.equal(auth.verifyAgentToken('badtoken', agentHash), false);
  assert.equal(auth.verifyAgentToken(rawAgentToken, pwHash), false);
  assert.equal(auth.verifyAgentToken('legacy-agent-tok', auth.hashPassword('legacy-agent-tok')), true);
});

test('crypto-util AES-256-GCM encryption, decryption, legacy compat, and tamper detection', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-crypto-test-'));
  const tmpBackend = path.join(tmpDir, 'backend');
  fs.mkdirSync(tmpBackend, { recursive: true });
  fs.copyFileSync(path.join(backendDir, 'crypto-util.js'), path.join(tmpBackend, 'crypto-util.js'));
  fs.symlinkSync(path.join(backendDir, 'node_modules'), path.join(tmpBackend, 'node_modules'));

  const prevKey = process.env.ENCRYPTION_KEY;
  process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
  try {
    const cryptoUtil = require(path.join(tmpBackend, 'crypto-util.js'));
    const plaintext = JSON.stringify({ bucket: 'my-bucket', secretAccessKey: 'super-secret' });
    const ciphertext = cryptoUtil.encrypt(plaintext);
    assert.ok(ciphertext.startsWith('gcm:'));
    assert.equal(cryptoUtil.decrypt(ciphertext), plaintext);

    const parts = ciphertext.split(':');
    parts[2] = '00'.repeat(16);
    assert.equal(cryptoUtil.decrypt(parts.join(':')), null);
    assert.equal(cryptoUtil.decrypt('raw-plaintext-value'), null);
    assert.equal(cryptoUtil.decryptOrLegacy('raw-plaintext-value'), 'raw-plaintext-value');
    assert.equal(cryptoUtil.decryptOrLegacy(ciphertext), plaintext);
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function createMockFtpServer() {
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.write('220 MockFTP Ready\r\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (buffer.includes('\n')) {
        const idx = buffer.indexOf('\n');
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        const cmd = line.split(/\s+/)[0].toUpperCase();
        if (cmd === 'USER') socket.write('331 Password required\r\n');
        else if (cmd === 'PASS') socket.write('230 Logged in\r\n');
        else if (cmd === 'SYST') socket.write('215 UNIX Type: L8\r\n');
        else if (cmd === 'FEAT') socket.write('211-Features\r\n UTF8\r\n211 End\r\n');
        else if (cmd === 'QUIT') { socket.write('221 Bye\r\n'); socket.end(); }
        else socket.write('200 OK\r\n');
      }
    });
  });
  return server;
}

function createMockSmtpServer(capturedEmails) {
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.write('220 mock-smtp ESMTP\r\n');
    let buffer = '';
    let inData = false;
    let expectingAuthLine = false;
    let bodyBuffer = '';

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (inData) {
        const endIdx = buffer.indexOf('\r\n.\r\n');
        if (endIdx === -1) return;
        bodyBuffer += buffer.slice(0, endIdx);
        buffer = buffer.slice(endIdx + 5);
        capturedEmails.push(bodyBuffer);
        bodyBuffer = '';
        inData = false;
        socket.write('250 Message queued\r\n');
      }
      while (!inData && buffer.includes('\n')) {
        const idx = buffer.indexOf('\n');
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (expectingAuthLine) {
          expectingAuthLine = false;
          socket.write('235 Auth OK\r\n');
          continue;
        }
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-mock-smtp\r\n250 AUTH PLAIN\r\n');
        } else if (upper.startsWith('AUTH PLAIN')) {
          if (line.trim() === 'AUTH PLAIN') {
            expectingAuthLine = true;
            socket.write('334 \r\n');
          } else {
            socket.write('235 Auth OK\r\n');
          }
        } else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO') || upper.startsWith('NOOP')) {
          socket.write('250 OK\r\n');
        } else if (upper === 'DATA') {
          inData = true;
          socket.write('354 Start mail input\r\n');
          const endIdx = buffer.indexOf('\r\n.\r\n');
          if (endIdx !== -1) {
            capturedEmails.push(buffer.slice(0, endIdx));
            buffer = buffer.slice(endIdx + 5);
            inData = false;
            socket.write('250 Message queued\r\n');
          }
        } else if (upper === 'QUIT') {
          socket.write('221 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 OK\r\n');
        }
      }
    });
  });
  return server;
}

async function listenLocal(srv, port = 0) {
  await new Promise((resolve) => srv.listen(port, '127.0.0.1', resolve));
  return srv.address().port;
}

async function startTestBackend(extraEnv = {}, existingTmpDir = null) {
  const tmpDir = existingTmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-sec-test-'));
  const testBackend = path.join(tmpDir, 'master-app/backend');
  const testAgentApp = path.join(tmpDir, 'agent-app');
  if (!existingTmpDir) {
    fs.mkdirSync(path.join(testBackend, 'data'), { recursive: true });
    fs.mkdirSync(testAgentApp, { recursive: true });

    for (const f of ['server.js', 'database.js', 'auth-util.js', 'crypto-util.js', 'notification-util.js', 'package.json']) {
      fs.copyFileSync(path.join(backendDir, f), path.join(testBackend, f));
    }
    fs.symlinkSync(path.join(backendDir, 'node_modules'), path.join(testBackend, 'node_modules'));
    fs.copyFileSync(path.join(repoRoot, 'agent-app/agent.js'), path.join(testAgentApp, 'agent.js'));
    fs.copyFileSync(path.join(repoRoot, 'agent-app/backup.js'), path.join(testAgentApp, 'backup.js'));
  }

  const port = 15200 + Math.floor(Math.random() * 5000);
  const encKey = extraEnv.ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');
  const child = spawn('node', ['server.js'], {
    cwd: testBackend,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'AdminPassword123!',
      DOMAIN: 'aegis.example.com',
      ENCRYPTION_KEY: encKey,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server startup timeout')), 10000);
    let errLogs = '';
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes(`running on port ${port}`)) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => {
      errLogs += chunk.toString();
    });
    child.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Server exited early with code ${code}: ${errLogs}`));
    });
  });

  return {
    base: `http://127.0.0.1:${port}`,
    tmpDir,
    encKey,
    testBackend,
    child,
    cleanup: () => {
      try { child.kill('SIGTERM'); } catch (_) {}
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('backend HTTP, credential encryption, SSRF protection, and WebSocket controls', async () => {
  const { base, testBackend, cleanup } = await startTestBackend();

  try {

    // 1. Malformed login input rejected cleanly without stack trace
    let res = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: { bad: true }, password: 'x' }),
    });
    assert.equal(res.status, 400);

    // 2. Per-IP rate limiting behind trusted proxy
    for (let i = 0; i < 10; i++) {
      const r = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.50' },
        body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
      });
      assert.equal(r.status, 401);
    }
    const blockedRes = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.50' },
      body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
    });
    assert.equal(blockedRes.status, 429);

    // 3. Valid login sets Secure, HttpOnly, SameSite=Strict cookie
    res = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.10',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({ username: 'admin', password: 'AdminPassword123!' }),
    });
    assert.equal(res.status, 200);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('Secure'));
    assert.ok(setCookie.includes('SameSite=Strict'));
    const sessionCookie = setCookie.split(';')[0];

    // 4. CORS rejects lookalike domains
    const badCors = await fetch(`${base}/api/me`, {
      headers: { Cookie: sessionCookie, Origin: 'https://aegis.example.com.attacker.tld' },
    });
    assert.equal(badCors.headers.get('access-control-allow-origin'), null);

    const goodCors = await fetch(`${base}/api/me`, {
      headers: { Cookie: sessionCookie, Origin: 'https://aegis.example.com' },
    });
    assert.equal(goodCors.headers.get('access-control-allow-origin'), 'https://aegis.example.com');

    // 5. Bundle download requires ?agent_id=
    const bundleNoId = await fetch(`${base}/api/agent-bundle.js`, {
      headers: { Authorization: 'Bearer fake-token' },
    });
    assert.equal(bundleNoId.status, 401);

    // 6. Notification secrets encrypted at rest and masked on GET /api/settings
    const notifSaveRes = await fetch(`${base}/api/settings/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        notification_smtp_pass: 'smtp-secret-value',
        notification_telegram_bot_token: '123456:ABCdefGHIjklMNOpqrsTUVwxyz1234',
        notification_cpu_threshold: '3.5',
      }),
    });
    assert.equal(notifSaveRes.status, 200);

    const settingsGetRes = await fetch(`${base}/api/settings`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(settingsGetRes.status, 200);
    const settingsPayload = await settingsGetRes.json();
    assert.equal(settingsPayload.notification_smtp_pass, '********');
    assert.equal(settingsPayload.notification_telegram_bot_token, '********');

    // 7. Create agents, destinations (testing SSRF guard), and jobs (files + MySQL DB secrets)
    const createAgentA = await fetch(`${base}/api/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ id: 'agent-a' }),
    });
    const agentAData = await createAgentA.json();
    assert.equal(createAgentA.status, 201);

    const createAgentB = await fetch(`${base}/api/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ id: 'agent-b' }),
    });
    const agentBData = await createAgentB.json();
    assert.equal(createAgentB.status, 201);

    // SSRF block against AWS/GCP metadata IPs on S3 verify & create
    for (const badEndpoint of ['http://169.254.169.254/latest', 'http://metadata.google.internal']) {
      const ssrfVerify = await fetch(`${base}/api/destinations/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          type: 's3',
          config: {
            endpoint: badEndpoint,
            bucket: 'bkt',
            region: 'us-east-1',
            accessKeyId: 'AKIA123',
            secretAccessKey: 'SECRET',
          },
        }),
      });
      assert.equal(ssrfVerify.status, 400);
    }

    const destRes = await fetch(`${base}/api/destinations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        name: 'Primary S3',
        type: 's3',
        config: { bucket: 'bkt', region: 'us-east-1', accessKeyId: 'AKIA123', secretAccessKey: 'SUPERSECRET' },
      }),
    });
    const destData = await destRes.json();
    assert.equal(destRes.status, 201);

    const badJobRes = await fetch(`${base}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        agent_id: 'agent-a',
        name: '../pwn',
        source_paths: ['/var/www'],
        destination_id: destData.id,
        cron_schedule: '0 2 * * *',
      }),
    });
    assert.equal(badJobRes.status, 400);

    const jobARes = await fetch(`${base}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        agent_id: 'agent-a',
        name: 'DB Backup A',
        backup_type: 'mysql',
        source_paths: { host: 'localhost', port: '3306', user: 'dbuser', password: 'DbSecretPassword!', database: 'prod_db' },
        destination_id: destData.id,
        cron_schedule: '0 2 * * *',
      }),
    });
    assert.equal(jobARes.status, 201);

    const jobBRes = await fetch(`${base}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        agent_id: 'agent-b',
        name: 'Job B',
        source_paths: ['/etc'],
        destination_id: destData.id,
        cron_schedule: '0 3 * * *',
      }),
    });
    const jobB = await jobBRes.json();
    assert.equal(jobBRes.status, 201);

    // 8. Dashboard sees redacted DB password & no dest_config; agent gets decrypted values; cross-agent access blocked
    const dashJobsRes = await fetch(`${base}/api/agents/agent-a/jobs`, {
      headers: { Cookie: sessionCookie },
    });
    const dashJobsBody = await dashJobsRes.json();
    assert.equal(dashJobsBody.jobs.length, 1);
    assert.equal(dashJobsBody.jobs[0].dest_config, undefined);
    assert.equal(JSON.parse(dashJobsBody.jobs[0].source_paths).password, '********');

    const agentJobsRes = await fetch(`${base}/api/agents/agent-a/jobs`, {
      headers: { Authorization: `Bearer ${agentAData.token}` },
    });
    const agentJobsBody = await agentJobsRes.json();
    assert.equal(agentJobsBody.jobs.length, 1);
    assert.ok(agentJobsBody.jobs[0].dest_config.includes('SUPERSECRET'));
    assert.equal(JSON.parse(agentJobsBody.jobs[0].source_paths).password, 'DbSecretPassword!');

    const horizontalAttempt = await fetch(`${base}/api/agents/agent-b/jobs`, {
      headers: { Authorization: `Bearer ${agentAData.token}` },
    });
    assert.equal(horizontalAttempt.status, 401);

    // Verify summary, destinations, downtime, rename, and timezone endpoints succeed cleanly without exposing secrets
    const dashSummaryRes = await fetch(`${base}/api/dashboard/summary`, { headers: { Cookie: sessionCookie } });
    assert.equal(dashSummaryRes.status, 200);
    const dashSummary = await dashSummaryRes.json();
    assert.equal(dashSummary.agents.length, 2);
    assert.equal(dashSummary.destinations.length, 1);
    assert.equal(dashSummary.destinations[0].config.secretAccessKey, '********');

    const agentSummaryRes = await fetch(`${base}/api/agents/agent-a/summary`, { headers: { Cookie: sessionCookie } });
    assert.equal(agentSummaryRes.status, 200);
    const agentSummary = await agentSummaryRes.json();
    assert.equal(agentSummary.jobs.length, 1);
    assert.equal(JSON.parse(agentSummary.jobs[0].source_paths).password, '********');

    const destListRes = await fetch(`${base}/api/destinations`, { headers: { Cookie: sessionCookie } });
    assert.equal(destListRes.status, 200);
    const destList = await destListRes.json();
    assert.equal(destList.length, 1);
    assert.equal(destList[0].config.secretAccessKey, '********');

    // Verify editing destination preserves masked secret, rejects SSRF/missing ID, and reloads job config
    const destEditRes = await fetch(`${base}/api/destinations/${destData.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
        'X-Forwarded-For': '203.0.113.20',
      },
      body: JSON.stringify({
        name: 'Primary S3 Updated',
        type: 's3',
        config: {
          bucket: 'bkt-v2',
          region: 'us-east-1',
          accessKeyId: 'AKIA123',
          secretAccessKey: '********',
        },
      }),
    });
    assert.equal(destEditRes.status, 200);

    const updatedDestListRes = await fetch(`${base}/api/destinations`, { headers: { Cookie: sessionCookie } });
    const updatedDestList = await updatedDestListRes.json();
    assert.equal(updatedDestList[0].name, 'Primary S3 Updated');
    assert.equal(updatedDestList[0].config.bucket, 'bkt-v2');
    assert.equal(updatedDestList[0].config.secretAccessKey, '********');

    const agentJobsAfterEditRes = await fetch(`${base}/api/agents/agent-a/jobs`, {
      headers: { Authorization: `Bearer ${agentAData.token}` },
    });
    const agentJobsAfterEdit = await agentJobsAfterEditRes.json();
    assert.ok(agentJobsAfterEdit.jobs[0].dest_config.includes('bkt-v2'));
    assert.ok(agentJobsAfterEdit.jobs[0].dest_config.includes('SUPERSECRET'));

    const destEditSsrfRes = await fetch(`${base}/api/destinations/${destData.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
        'X-Forwarded-For': '203.0.113.20',
      },
      body: JSON.stringify({
        name: 'Primary S3 Updated',
        type: 's3',
        config: {
          endpoint: 'http://169.254.169.254/latest',
          bucket: 'bkt-v2',
          region: 'us-east-1',
          accessKeyId: 'AKIA123',
          secretAccessKey: '********',
        },
      }),
    });
    assert.equal(destEditSsrfRes.status, 400);

    const destMissingEditRes = await fetch(`${base}/api/destinations/dest_nonexistent`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
        'X-Forwarded-For': '203.0.113.20',
      },
      body: JSON.stringify({
        name: 'Missing',
        type: 's3',
        config: { bucket: 'bkt', region: 'us-east-1', accessKeyId: 'AKIA', secretAccessKey: 'SEC' },
      }),
    });
    assert.equal(destMissingEditRes.status, 404);

    // Verify FTP destination secret retention during edit & real verify-by-id
    const mockFtp = createMockFtpServer();
    const ftpPort = await listenLocal(mockFtp);
    try {
      const ftpCreateRes = await fetch(`${base}/api/destinations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sessionCookie,
          'X-Forwarded-For': '203.0.113.20',
        },
        body: JSON.stringify({
          name: 'Legacy FTP',
          type: 'ftp',
          config: { host: '127.0.0.1', port: ftpPort, user: 'ftpuser', password: 'FtpPassword!' },
        }),
      });
      const ftpData = await ftpCreateRes.json();
      assert.equal(ftpCreateRes.status, 201);

      const ftpVerifyByIdRes = await fetch(`${base}/api/destinations/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sessionCookie,
          'X-Forwarded-For': '203.0.113.20',
        },
        body: JSON.stringify({
          id: ftpData.id,
          type: 'ftp',
          config: { host: '127.0.0.1', port: ftpPort, user: 'ftpuser', password: '********' },
        }),
      });
      assert.equal(ftpVerifyByIdRes.status, 200);

      const ftpDeleteRes = await fetch(`${base}/api/destinations/${ftpData.id}`, {
        method: 'DELETE',
        headers: { Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.20' },
      });
      assert.equal(ftpDeleteRes.status, 200);
    } finally {
      mockFtp.closeAllConnections?.();
      await new Promise((resolve) => mockFtp.close(resolve));
    }

    const tzRes = await fetch(`${base}/api/settings/timezone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ timezone: 'UTC' }),
    });
    assert.equal(tzRes.status, 200);

    // Verify encrypted DB values at rest inside SQLite
    const auth = require(path.join(backendDir, 'auth-util.js'));
    const testDb = new Database(path.join(testBackend, 'data/aegissight.sqlite'));
    const rawSmtpPassRow = testDb.prepare("SELECT value FROM settings WHERE key = 'notification_smtp_pass'").get();
    assert.ok(rawSmtpPassRow.value.startsWith('gcm:'));

    const dbJobRow = testDb.prepare("SELECT source_paths FROM backup_jobs WHERE agent_id = 'agent-a'").get();
    assert.ok(JSON.parse(dbJobRow.source_paths).password.startsWith('gcm:'));

    // 9. Non-admin RBAC enforcement + expired session rejection
    testDb.prepare('INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)').run(
      'user_viewer',
      'viewer',
      auth.hashPassword('ViewerPass123!'),
      'viewer'
    );
    testDb.prepare("INSERT INTO sessions (id, user_id, created_at) VALUES (?, ?, datetime('now', '-25 hours'))").run(
      'expired-session-id',
      'user_viewer'
    );

    const viewerLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.11' },
      body: JSON.stringify({ username: 'viewer', password: 'ViewerPass123!' }),
    });
    const viewerCookie = viewerLogin.headers.get('set-cookie').split(';')[0];

    for (const adminRoute of ['/api/users', '/api/settings', '/api/update/status', '/api/update/backups', '/api/notifications/logs']) {
      const r = await fetch(`${base}${adminRoute}`, { headers: { Cookie: viewerCookie } });
      assert.equal(r.status, 403, `Expected 403 for viewer on ${adminRoute}`);
    }
    const viewerHealthCheck = await fetch(`${base}/api/destinations/check-health`, {
      method: 'POST',
      headers: { Cookie: viewerCookie },
    });
    assert.equal(viewerHealthCheck.status, 403);
    const viewerEditDest = await fetch(`${base}/api/destinations/${destData.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
      body: JSON.stringify({ name: 'Hacked', type: 'ftp', config: { host: 'evil.com', user: 'a', password: 'b' } }),
    });
    assert.equal(viewerEditDest.status, 403);

    // 10. WebSocket checks: expired session rejected, dashboard cannot forge agent:job_status, cross-agent poisoning blocked
    await new Promise((resolve, reject) => {
      const sock = io(base, {
        extraHeaders: { Cookie: 'aegissight_session=expired-session-id' },
        reconnection: false,
      });
      sock.on('connect', () => { sock.close(); reject(new Error('Expired session connected!')); });
      sock.on('connect_error', () => { sock.close(); resolve(); });
    });

    const dashSock = io(base, {
      extraHeaders: { Cookie: sessionCookie },
      reconnection: false,
    });
    await new Promise((resolve) => dashSock.on('connect', resolve));
    dashSock.emit('agent:job_status', {
      history_id: 'hist-forged-by-dash',
      job_id: jobB.id,
      status: 'success',
      progress: 100,
      archive_name: 'evil.tar.gz',
    });

    const agentBSock = io(base, {
      auth: { token: agentBData.token, agent_id: 'agent-b' },
      reconnection: false,
    });
    await new Promise((resolve) => agentBSock.on('connect', resolve));
    agentBSock.emit('agent:job_status', {
      history_id: 'hist-b-legit',
      job_id: jobB.id,
      status: 'success',
      progress: 100,
      logs: 'Legit log',
      archive_name: 'legit-b.tar.gz',
    });

    const agentASock = io(base, {
      auth: { token: agentAData.token, agent_id: 'agent-a' },
      reconnection: false,
    });
    await new Promise((resolve) => agentASock.on('connect', resolve));
    agentASock.emit('agent:job_status', {
      history_id: 'hist-b-legit',
      job_id: jobB.id,
      status: 'success',
      progress: 100,
      logs: 'POISONED',
      archive_name: 'poisoned.tar.gz',
    });
    agentASock.emit('agent:register', null);
    agentASock.emit('agent:telemetry', null);
    agentASock.emit('agent:job_status', null);
    agentASock.emit('agent:restore_status', null);

    await new Promise((r) => setTimeout(r, 300));

    assert.equal(testDb.prepare('SELECT * FROM backup_history WHERE id = ?').get('hist-forged-by-dash'), undefined);
    const legitRow = testDb.prepare('SELECT * FROM backup_history WHERE id = ?').get('hist-b-legit');
    assert.ok(legitRow);
    assert.equal(legitRow.archive_name, 'legit-b.tar.gz');

    dashSock.close();
    agentASock.close();
    agentBSock.close();
    testDb.close();
  } finally {
    cleanup();
  }
});

test('downtime grace period ignores brief reconnects and records sustained outages', async () => {
  const { base, testBackend, cleanup } = await startTestBackend({ OFFLINE_GRACE_MS: '1200' });

  try {
    const loginRes = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminPassword123!' }),
    });
    assert.equal(loginRes.status, 200);
    const sessionCookie = loginRes.headers.get('set-cookie').split(';')[0];

    const createRes = await fetch(`${base}/api/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ id: 'agent-flap' }),
    });
    const agentData = await createRes.json();
    assert.equal(createRes.status, 201);

    const testDb = new Database(path.join(testBackend, 'data/aegissight.sqlite'));
    const connectAgent = async () => {
      const sock = io(base, {
        auth: { token: agentData.token, agent_id: 'agent-flap' },
        reconnection: false,
      });
      await new Promise((resolve, reject) => {
        sock.once('connect', resolve);
        sock.once('connect_error', reject);
      });
      sock.emit('agent:register', {
        id: 'agent-flap',
        hostname: 'flap-host',
        ip_address: '10.0.0.5',
        platform: 'linux',
      });
      await new Promise((r) => setTimeout(r, 150));
      return sock;
    };

    // 1. Overlapping sibling socket disconnect must not start downtime
    const sock1 = await connectAgent();
    const sock2 = await connectAgent();
    sock1.close();
    await new Promise((r) => setTimeout(r, 1400));

    assert.equal(testDb.prepare("SELECT status FROM agents WHERE id = 'agent-flap'").get().status, 'online');
    assert.equal(testDb.prepare("SELECT COUNT(*) AS c FROM agent_downtime_events WHERE agent_id = 'agent-flap'").get().c, 0);

    // 2. Disconnect + reconnect within grace window must produce 0 downtime events
    sock2.close();
    await new Promise((r) => setTimeout(r, 300));
    const sock3 = await connectAgent();
    await new Promise((r) => setTimeout(r, 1200));

    assert.equal(testDb.prepare("SELECT status FROM agents WHERE id = 'agent-flap'").get().status, 'online');
    assert.equal(testDb.prepare("SELECT COUNT(*) AS c FROM agent_downtime_events WHERE agent_id = 'agent-flap'").get().c, 0);

    // 3. Sustained disconnect beyond grace window records 1 outage, closed upon recovery
    sock3.close();
    await new Promise((r) => setTimeout(r, 1600));

    assert.equal(testDb.prepare("SELECT status FROM agents WHERE id = 'agent-flap'").get().status, 'offline');
    const outageRows = testDb.prepare("SELECT * FROM agent_downtime_events WHERE agent_id = 'agent-flap'").all();
    assert.equal(outageRows.length, 1);
    assert.equal(outageRows[0].end_time, null);

    const sock4 = await connectAgent();
    assert.equal(testDb.prepare("SELECT status FROM agents WHERE id = 'agent-flap'").get().status, 'online');
    const recoveredRows = testDb.prepare("SELECT * FROM agent_downtime_events WHERE agent_id = 'agent-flap'").all();
    assert.equal(recoveredRows.length, 1);
    assert.ok(recoveredRows[0].end_time !== null);

    sock4.close();
    testDb.close();
  } finally {
    cleanup();
  }
});

test('notification triggers: event gating, downtime recovery, backup outcomes, destination health transitions, and delivery logs', async () => {
  const capturedEmails = [];
  const smtpServer = createMockSmtpServer(capturedEmails);
  const smtpPort = await listenLocal(smtpServer);

  let ftpServer = createMockFtpServer();
  const ftpPort = await listenLocal(ftpServer);

  const { base, cleanup } = await startTestBackend({ OFFLINE_GRACE_MS: '600' });

  try {
    const loginRes = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminPassword123!' }),
    });
    assert.equal(loginRes.status, 200);
    const sessionCookie = loginRes.headers.get('set-cookie').split(';')[0];

    // Configure SMTP channel + triggers (backup_started OFF)
    const saveNotifRes = await fetch(`${base}/api/settings/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.30' },
      body: JSON.stringify({
        notification_enabled_smtp: 'true',
        notification_smtp_host: '127.0.0.1',
        notification_smtp_port: String(smtpPort),
        notification_smtp_user: 'alerts@example.com',
        notification_smtp_pass: 'smtp-pass-123',
        notification_smtp_from: 'alerts@example.com',
        notification_smtp_to: 'ops@example.com',
        notify_on_downtime: 'true',
        notify_on_backup_failed: 'true',
        notify_on_backup_success: 'true',
        notify_on_backup_started: 'false',
        notify_on_destination_error: 'true',
        notify_on_telemetry: 'true',
        destination_check_interval_minutes: 0,
      }),
    });
    assert.equal(saveNotifRes.status, 200);

    // 1. Test SMTP button logs test delivery and delivers email
    const testSmtpRes = await fetch(`${base}/api/settings/notifications/test-smtp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.30' },
      body: JSON.stringify({
        host: '127.0.0.1',
        port: String(smtpPort),
        user: 'alerts@example.com',
        pass: '********',
        from: 'alerts@example.com',
        to: 'ops@example.com',
      }),
    });
    assert.equal(testSmtpRes.status, 200);
    assert.ok(capturedEmails.some((e) => e.includes('SMTP Alert Test')));

    // 2. Destination health monitoring: healthy -> unreachable (single alert) -> recovered
    const destCreateRes = await fetch(`${base}/api/destinations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.30' },
      body: JSON.stringify({
        name: 'Hetzner FTP',
        type: 'ftp',
        config: { host: '127.0.0.1', port: ftpPort, user: 'ftpuser', password: 'secret' },
      }),
    });
    assert.equal(destCreateRes.status, 201);

    const checkHealthy = await (await fetch(`${base}/api/destinations/check-health`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.30' },
    })).json();
    assert.equal(checkHealthy.healthy, 1);
    assert.equal(checkHealthy.unreachable, 0);

    // Take FTP down and verify only 1 unreachable alert is dispatched across repeated checks
    ftpServer.closeAllConnections?.();
    await new Promise((resolve) => ftpServer.close(resolve));
    const checkDown1 = await (await fetch(`${base}/api/destinations/check-health`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.30' },
    })).json();
    assert.equal(checkDown1.unreachable, 1);

    await fetch(`${base}/api/destinations/check-health`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.30' },
    });

    await new Promise((r) => setTimeout(r, 300));
    const unreachableEmails = capturedEmails.filter((e) => e.includes('Backup Destination Unreachable: Hetzner FTP'));
    assert.equal(unreachableEmails.length, 1);

    // Bring FTP back up on the same port and confirm recovery notification
    ftpServer = createMockFtpServer();
    await listenLocal(ftpServer, ftpPort);
    const checkRecovered = await (await fetch(`${base}/api/destinations/check-health`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.30' },
    })).json();
    assert.equal(checkRecovered.healthy, 1);

    await new Promise((r) => setTimeout(r, 300));
    assert.equal(capturedEmails.filter((e) => e.includes('Backup Destination Recovered: Hetzner FTP')).length, 1);

    // 3. Backup outcomes & first-time connect vs downtime/recovery notifications
    const agentRes = await fetch(`${base}/api/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.30' },
      body: JSON.stringify({ id: 'agent_notif_test' }),
    });
    const agentData = await agentRes.json();
    const destId = (await destCreateRes.json()).id;

    const jobRes = await fetch(`${base}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie, 'X-Forwarded-For': '203.0.113.30' },
      body: JSON.stringify({
        agent_id: 'agent_notif_test',
        name: 'Nightly Archive',
        source_paths: ['/var/www'],
        destination_id: destId,
        cron_schedule: '0 2 * * *',
      }),
    });
    const jobData = await jobRes.json();

    const sock1 = io(base, {
      auth: { token: agentData.token, agent_id: 'agent_notif_test' },
      reconnection: false,
    });
    await new Promise((resolve) => sock1.once('connect', resolve));
    sock1.emit('agent:register', {
      id: 'agent_notif_test',
      hostname: 'notif-server',
      ip_address: '10.0.0.9',
      platform: 'linux',
    });
    await new Promise((r) => setTimeout(r, 200));

    // Initial register must NOT trigger recovery email
    assert.equal(capturedEmails.filter((e) => e.includes('Agent Server Recovered')).length, 0);

    // Running -> success & running -> failed (started suppressed because notify_on_backup_started is false)
    sock1.emit('agent:job_status', {
      history_id: 'hist-n1',
      job_id: jobData.id,
      status: 'running',
      progress: 10,
      logs: 'Started',
    });
    await new Promise((r) => setTimeout(r, 150));
    sock1.emit('agent:job_status', {
      history_id: 'hist-n1',
      job_id: jobData.id,
      status: 'success',
      progress: 100,
      file_size: 2048576,
      archive_name: 'nightly-2026.tar.gz',
      logs: 'Done',
    });

    sock1.emit('agent:job_status', {
      history_id: 'hist-n2',
      job_id: jobData.id,
      status: 'running',
      progress: 10,
      logs: 'Started',
    });
    await new Promise((r) => setTimeout(r, 150));
    sock1.emit('agent:job_status', {
      history_id: 'hist-n2',
      job_id: jobData.id,
      status: 'failed',
      progress: 0,
      logs: 'S3 timeout',
    });
    await new Promise((r) => setTimeout(r, 350));

    assert.equal(capturedEmails.filter((e) => e.includes('Backup Job Started')).length, 0);
    assert.equal(capturedEmails.filter((e) => e.includes('Backup Job Succeeded: Nightly Archive')).length, 1);
    assert.equal(capturedEmails.filter((e) => e.includes('Backup Job FAILED: Nightly Archive')).length, 1);

    // Disconnect past grace -> offline alert, reconnect -> recovery alert
    sock1.close();
    await new Promise((r) => setTimeout(r, 1000));
    assert.equal(capturedEmails.filter((e) => e.includes('Agent Server Offline: notif-server')).length, 1);

    const sock2 = io(base, {
      auth: { token: agentData.token, agent_id: 'agent_notif_test' },
      reconnection: false,
    });
    await new Promise((resolve) => sock2.once('connect', resolve));
    sock2.emit('agent:register', {
      id: 'agent_notif_test',
      hostname: 'notif-server',
      ip_address: '10.0.0.9',
      platform: 'linux',
    });
    await new Promise((r) => setTimeout(r, 350));
    assert.equal(capturedEmails.filter((e) => e.includes('Agent Server Recovered: notif-server')).length, 1);

    // 4. Notification delivery log audit check
    const logsRes = await fetch(`${base}/api/notifications/logs`, { headers: { Cookie: sessionCookie } });
    assert.equal(logsRes.status, 200);
    const logsList = await logsRes.json();
    assert.ok(logsList.some((r) => r.event_type === 'destination' && r.status === 'sent'));
    assert.ok(logsList.some((r) => r.event_type === 'backup_success' && r.status === 'sent'));
    assert.ok(logsList.some((r) => r.event_type === 'backup_failed' && r.status === 'sent'));
    assert.ok(logsList.some((r) => r.event_type === 'downtime' && r.subject.includes('Recovered')));

    sock2.close();
  } finally {
    cleanup();
    smtpServer.closeAllConnections?.();
    await new Promise((resolve) => smtpServer.close(resolve));
    try { ftpServer.closeAllConnections?.(); await new Promise((resolve) => ftpServer.close(resolve)); } catch (_) {}
  }
});

test('Telegram notifications use HTML escaping safely for underscores and angle brackets', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-tg-test-'));
  const tmpBackend = path.join(tmpDir, 'backend');
  fs.mkdirSync(path.join(tmpBackend, 'data'), { recursive: true });
  for (const f of ['notification-util.js', 'database.js', 'auth-util.js', 'crypto-util.js', 'package.json']) {
    fs.copyFileSync(path.join(backendDir, f), path.join(tmpBackend, f));
  }
  fs.symlinkSync(path.join(backendDir, 'node_modules'), path.join(tmpBackend, 'node_modules'));

  const prevKey = process.env.ENCRYPTION_KEY;
  const prevFetch = global.fetch;
  process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

  const requests = [];
  global.fetch = async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ ok: true }) };
  };

  try {
    const tmpDb = require(path.join(tmpBackend, 'database.js'));
    const cryptoUtil = require(path.join(tmpBackend, 'crypto-util.js'));
    const notifUtil = require(path.join(tmpBackend, 'notification-util.js'));

    tmpDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('notification_enabled_telegram', 'true')").run();
    tmpDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('notification_telegram_bot_token', ?)").run(
      cryptoUtil.encrypt('123456:ABCdefGHIjklMNOpqrsTUVwxyz1234')
    );
    tmpDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('notification_telegram_chat_id', '-1001234567890')").run();

    await notifUtil.sendNotification(
      'Agent Server Offline: agent_4988',
      'Error in <backup> script & path_with_underscores',
      { eventType: 'downtime' }
    );

    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.parse_mode, 'HTML');
    assert.ok(requests[0].body.text.includes('agent_4988'));
    assert.ok(requests[0].body.text.includes('&lt;backup&gt; script &amp; path_with_underscores'));

    const savedLog = tmpDb.prepare("SELECT event_type, channel, status FROM notification_logs ORDER BY id DESC LIMIT 1").get();
    assert.deepEqual(savedLog, { event_type: 'downtime', channel: 'telegram', status: 'sent' });
  } finally {
    global.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('update status reports capabilities and WAL-safe snapshot rollback restores state cleanly', async () => {
  const firstRun = await startTestBackend();
  const { tmpDir, encKey, testBackend } = firstRun;
  let secondRun = null;

  try {
    const loginRes = await fetch(`${firstRun.base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminPassword123!' }),
    });
    const sessionCookie = loginRes.headers.get('set-cookie').split(';')[0];

    const statusRes = await fetch(`${firstRun.base}/api/update/status`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.canSelfUpdate, false);
    assert.ok(statusJson.hostUpdateCommand.includes('./update.sh'));

    // Create agent before snapshot
    await fetch(`${firstRun.base}/api/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ id: 'agent_before_snap' }),
    });

    const snapRes = await fetch(`${firstRun.base}/api/update/snapshot`, {
      method: 'POST',
      headers: { Cookie: sessionCookie },
    });
    assert.equal(snapRes.status, 200);
    const { filename: snapFilename } = await snapRes.json();

    // Mutate DB after snapshot (into SQLite WAL)
    await fetch(`${firstRun.base}/api/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ id: 'agent_after_snap' }),
    });

    const exitPromise = new Promise((resolve) => firstRun.child.once('exit', (code) => resolve(code)));
    const rollbackRes = await fetch(`${firstRun.base}/api/update/rollback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ filename: snapFilename }),
    });
    assert.equal(rollbackRes.status, 200);
    const rollbackText = await rollbackRes.text();
    assert.ok(rollbackText.includes('Database restored cleanly'));

    const exitCode = await exitPromise;
    assert.equal(exitCode, 0);
    assert.equal(fs.existsSync(path.join(testBackend, 'data/aegissight.sqlite-wal')), false);

    // Relaunch on the same restored directory and verify post-snapshot mutation was reverted
    secondRun = await startTestBackend({ ENCRYPTION_KEY: encKey }, tmpDir);
    const login2 = await fetch(`${secondRun.base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminPassword123!' }),
    });
    const cookie2 = login2.headers.get('set-cookie').split(';')[0];
    const agentsRes = await fetch(`${secondRun.base}/api/agents`, { headers: { Cookie: cookie2 } });
    const agentsList = await agentsRes.json();
    assert.ok(agentsList.some((a) => a.id === 'agent_before_snap'));
    assert.equal(agentsList.some((a) => a.id === 'agent_after_snap'), false);
  } finally {
    try { firstRun.child.kill('SIGTERM'); } catch (_) {}
    if (secondRun) secondRun.cleanup();
    else fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
