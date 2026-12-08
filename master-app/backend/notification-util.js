const nodemailer = require('nodemailer');
const db = require('./database');
const { decryptOrLegacy } = require('./crypto-util');

const TELEGRAM_TOKEN_RE = /^\d+:[A-Za-z0-9_-]{20,}$/;
const TELEGRAM_CHAT_ID_RE = /^(-?\d+|@[A-Za-z0-9_]{5,})$/;
const MAX_NOTIFICATION_LOGS = 500;

const EVENT_SETTING_MAP = {
  downtime: { settingKey: 'notify_on_downtime', defaultEnabled: true },
  backup_failed: { settingKey: 'notify_on_backup_failed', defaultEnabled: true },
  backup_success: { settingKey: 'notify_on_backup_success', defaultEnabled: true },
  backup_started: { settingKey: 'notify_on_backup_started', defaultEnabled: false },
  destination: { settingKey: 'notify_on_destination_error', defaultEnabled: true },
  telemetry: { settingKey: 'notify_on_telemetry', defaultEnabled: true },
};

function isValidSmtpPort(portNum) {
  return Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535;
}

function isSafeHeaderHost(val) {
  return typeof val === 'string' && val.trim().length > 0 && val.trim().length <= 253 && !/[\r\n\0\s]/.test(val.trim());
}

function sanitizeTelegramError(err, token) {
  const msg = String(err && err.message ? err.message : err || 'Telegram request failed');
  return token ? msg.split(token).join('[REDACTED]') : msg;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Memory map to track active metric alerts for each agent
// format: { 'agent_id:cpu': true/false, 'agent_id:ram': true/false }
const activeMetricAlerts = new Map();

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function isNotificationEventEnabled(eventType) {
  if (!eventType || !Object.prototype.hasOwnProperty.call(EVENT_SETTING_MAP, eventType)) {
    return true;
  }
  const rule = EVENT_SETTING_MAP[eventType];
  const raw = getSetting(rule.settingKey);
  if (raw === null || raw === undefined || raw === '') {
    return rule.defaultEnabled;
  }
  return raw === 'true';
}

function recordNotificationLog(eventType, channel, status, subject, message, error = '') {
  try {
    db.prepare(`
      INSERT INTO notification_logs (event_type, channel, status, subject, message, error)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      String(eventType || 'system').slice(0, 64),
      String(channel || '').slice(0, 32),
      String(status || '').slice(0, 32),
      String(subject || '').slice(0, 255),
      String(message || '').slice(0, 2000),
      String(error || '').slice(0, 1000)
    );
    db.prepare(`
      DELETE FROM notification_logs
      WHERE id NOT IN (SELECT id FROM notification_logs ORDER BY id DESC LIMIT ?)
    `).run(MAX_NOTIFICATION_LOGS);
  } catch (err) {
    console.error('Error recording notification log:', err.message);
  }
}

async function sendNotification(subject, text, options = {}) {
  const eventType = options && typeof options === 'object' ? options.eventType || 'system' : 'system';
  if (!isNotificationEventEnabled(eventType)) {
    return { skipped: true, reason: 'event_disabled' };
  }

  const smtpEnabled = getSetting('notification_enabled_smtp') === 'true';
  const telegramEnabled = getSetting('notification_enabled_telegram') === 'true';
  if (!smtpEnabled && !telegramEnabled) {
    return { skipped: true, reason: 'no_channels_enabled' };
  }

  console.log(`[Notification:${eventType}] Dispatching alert: "${subject}"`);

  // 1. SMTP Notification
  if (smtpEnabled) {
    try {
      const host = getSetting('notification_smtp_host');
      const port = parseInt(getSetting('notification_smtp_port'), 10) || 587;
      const user = getSetting('notification_smtp_user');
      const pass = decryptOrLegacy(getSetting('notification_smtp_pass'));
      const from = getSetting('notification_smtp_from');
      const to = getSetting('notification_smtp_to');
      if (!isSafeHeaderHost(host) || !isValidSmtpPort(port)) {
        throw new Error('Invalid SMTP host or port');
      }

      if (!host || !to || (user && !pass)) {
        throw new Error('SMTP settings incomplete (host, recipient, or credentials missing)');
      }

      const transporter = nodemailer.createTransport({
        host: String(host).trim(),
        port,
        secure: port === 465, // true for 465, false for other ports
        auth: user ? { user: String(user).trim(), pass } : undefined,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });

      await transporter.sendMail({
        from: from || user,
        to,
        subject: `[AegisSight Alert] ${subject}`,
        text
      });
      console.log('✓ SMTP email sent successfully.');
      recordNotificationLog(eventType, 'smtp', 'sent', subject, text);
    } catch (err) {
      console.error('Error sending SMTP notification:', err.message);
      recordNotificationLog(eventType, 'smtp', 'failed', subject, text, err.message);
    }
  }

  // 2. Telegram Notification
  if (telegramEnabled) {
    let token = '';
    try {
      token = decryptOrLegacy(getSetting('notification_telegram_bot_token'));
      const chatId = getSetting('notification_telegram_chat_id');

      if (!token || !chatId) {
        throw new Error('Telegram bot token or chat ID is missing');
      }
      if (!TELEGRAM_TOKEN_RE.test(String(token).trim()) || !TELEGRAM_CHAT_ID_RE.test(String(chatId).trim())) {
        throw new Error('Invalid Telegram bot token or chat ID format');
      }
      const message = `<b>AegisSight Alert</b>\n\n<b>${escapeHtml(subject)}</b>\n${escapeHtml(text)}`;
      const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(String(token).trim())}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: String(chatId).trim(),
          text: message,
          parse_mode: 'HTML'
        }),
        signal: AbortSignal.timeout(10000)
      });
      const resData = await response.json().catch(() => ({}));
      if (response.ok && resData.ok) {
        console.log('✓ Telegram alert sent successfully.');
        recordNotificationLog(eventType, 'telegram', 'sent', subject, text);
      } else {
        throw new Error(resData.description || `Telegram API responded with ${response.status}`);
      }
    } catch (err) {
      const safeErr = sanitizeTelegramError(err, token);
      console.error('Error sending Telegram notification:', safeErr);
      recordNotificationLog(eventType, 'telegram', 'failed', subject, text, safeErr);
    }
  }
}

async function testSmtpSettings(config) {
  const { host, port, user, pass, from, to } = config;
  const portNum = parseInt(port, 10) || 587;
  const subject = '[AegisSight] SMTP Alert Test';
  const text = 'Connection test successful! AegisSight email alerts are configured correctly.';
  try {
    if (!isSafeHeaderHost(host) || !isValidSmtpPort(portNum)) {
      throw new Error('Invalid SMTP host or port');
    }
    const transporter = nodemailer.createTransport({
      host: String(host).trim(),
      port: portNum,
      secure: portNum === 465,
      auth: user ? { user: String(user).trim(), pass: decryptOrLegacy(pass) } : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    });
    const info = await transporter.sendMail({
      from: from || user,
      to: to || user,
      subject,
      text
    });
    recordNotificationLog('test', 'smtp', 'sent', subject, text);
    return info;
  } catch (err) {
    recordNotificationLog('test', 'smtp', 'failed', subject, text, err.message);
    throw err;
  }
}

async function testTelegramSettings(config) {
  const token = decryptOrLegacy(config.token);
  const chatId = config.chatId;
  const subject = 'AegisSight Bot Test';
  const text = 'Connection test successful! This Telegram bot is now configured to receive alerts from your AegisSight server.';
  try {
    if (!TELEGRAM_TOKEN_RE.test(String(token || '').trim()) || !TELEGRAM_CHAT_ID_RE.test(String(chatId || '').trim())) {
      throw new Error('Invalid Telegram bot token or chat ID format');
    }
    const message = `<b>${escapeHtml(subject)}</b>\n\n${escapeHtml(text)}`;
    const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(String(token).trim())}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: String(chatId).trim(), text: message, parse_mode: 'HTML' }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.description || `Telegram API responded with ${response.status}`);
    }
    const resData = await response.json();
    recordNotificationLog('test', 'telegram', 'sent', subject, text);
    return resData;
  } catch (err) {
    const safeErr = sanitizeTelegramError(err, token);
    recordNotificationLog('test', 'telegram', 'failed', subject, text, safeErr);
    throw new Error(safeErr);
  }
}

function checkTelemetryAlerts(agentId, hostname, cpuLoad, ramUsage) {
  const cpuThreshold = parseFloat(getSetting('notification_cpu_threshold')) || 2.0;
  const ramThreshold = parseFloat(getSetting('notification_ram_threshold')) || 80.0;

  const currentCpu = parseFloat(cpuLoad) || 0;
  const currentRam = parseFloat(ramUsage) || 0;

  // 1. CPU Alert Toggling
  const cpuKey = `${agentId}:cpu`;
  const cpuAlertActive = activeMetricAlerts.get(cpuKey) || false;
  if (currentCpu > cpuThreshold && !cpuAlertActive) {
    activeMetricAlerts.set(cpuKey, true);
    sendNotification(
      `High CPU Load: ${hostname}`,
      `Agent "${hostname}" (${agentId}) load average is currently ${currentCpu}, exceeding the threshold of ${cpuThreshold}.`,
      { eventType: 'telemetry' }
    );
  } else if (currentCpu <= cpuThreshold && cpuAlertActive) {
    activeMetricAlerts.set(cpuKey, false);
    sendNotification(
      `CPU Load Recovered: ${hostname}`,
      `Agent "${hostname}" (${agentId}) load average has returned to normal: ${currentCpu} (threshold: ${cpuThreshold}).`,
      { eventType: 'telemetry' }
    );
  }

  // 2. RAM Alert Toggling
  const ramKey = `${agentId}:ram`;
  const ramAlertActive = activeMetricAlerts.get(ramKey) || false;
  if (currentRam > ramThreshold && !ramAlertActive) {
    activeMetricAlerts.set(ramKey, true);
    sendNotification(
      `High Memory Usage: ${hostname}`,
      `Agent "${hostname}" (${agentId}) memory usage is currently ${currentRam}%, exceeding the threshold of ${ramThreshold}%.`,
      { eventType: 'telemetry' }
    );
  } else if (currentRam <= ramThreshold && ramAlertActive) {
    activeMetricAlerts.set(ramKey, false);
    sendNotification(
      `Memory Usage Recovered: ${hostname}`,
      `Agent "${hostname}" (${agentId}) memory usage has returned to normal: ${currentRam}% (threshold: ${ramThreshold}%).`,
      { eventType: 'telemetry' }
    );
  }
}

module.exports = {
  sendNotification,
  testSmtpSettings,
  testTelegramSettings,
  checkTelemetryAlerts,
  isNotificationEventEnabled,
};
