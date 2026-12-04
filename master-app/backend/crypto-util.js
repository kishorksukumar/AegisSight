require('dotenv').config();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const GCM_ALGORITHM = 'aes-256-gcm';
const CBC_ALGORITHM = 'aes-256-cbc';
const DATA_DIR = path.join(__dirname, 'data');
const KEY_FILE_PATH = path.join(DATA_DIR, '.encryption_key');
const HEX_KEY_RE = /^[0-9a-fA-F]{64}$/;

function loadOrCreateEncryptionKey() {
  const envKey = process.env.ENCRYPTION_KEY;
  if (envKey && envKey.trim() !== '') {
    const trimmed = envKey.trim();
    if (!HEX_KEY_RE.test(trimmed)) {
      throw new Error('FATAL: ENCRYPTION_KEY must be a 64-character hexadecimal string (32 bytes).');
    }
    return trimmed;
  }

  // Persist generated fallback key inside the /app/data volume so container recreates do not lose it
  if (fs.existsSync(KEY_FILE_PATH)) {
    const fileKey = fs.readFileSync(KEY_FILE_PATH, 'utf8').trim();
    if (HEX_KEY_RE.test(fileKey)) {
      try { fs.chmodSync(KEY_FILE_PATH, 0o600); } catch (_) {}
      process.env.ENCRYPTION_KEY = fileKey;
      return fileKey;
    }
  }

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  const newKey = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(KEY_FILE_PATH, `${newKey}\n`, { mode: 0o600 });
  process.env.ENCRYPTION_KEY = newKey;
  console.warn('⚠️ Generated persistent ENCRYPTION_KEY in data/.encryption_key. Set ENCRYPTION_KEY in .env and back it up securely!');
  return newKey;
}

const key = Buffer.from(loadOrCreateEncryptionKey(), 'hex');

function isEncryptedPayload(text) {
  if (!text || typeof text !== 'string') return false;
  if (text.startsWith('gcm:') || text.startsWith('cbc:')) return true;
  const parts = text.split(':');
  return parts.length === 2 && /^[0-9a-fA-F]{32}$/.test(parts[0]) && /^[0-9a-fA-F]+$/.test(parts[1]);
}

function encrypt(text) {
  if (!text) return text;
  const iv = crypto.randomBytes(12); // GCM standard IV size
  const cipher = crypto.createCipheriv(GCM_ALGORITHM, key, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  // Return explicitly versioned GCM payload
  return `gcm:${iv.toString('hex')}:${authTag}:${encrypted}`;
}

function decrypt(text) {
  if (!text || typeof text !== 'string') return text;

  try {
    if (text.startsWith('gcm:')) {
      const parts = text.split(':');
      if (parts.length !== 4) throw new Error('Invalid GCM payload');
      const iv = Buffer.from(parts[1], 'hex');
      const authTag = Buffer.from(parts[2], 'hex');
      const encryptedText = Buffer.from(parts[3], 'hex');
      if (iv.length !== 12 || authTag.length !== 16) {
        throw new Error('Invalid GCM IV or authentication tag length');
      }

      const decipher = crypto.createDecipheriv(GCM_ALGORITHM, key, iv, { authTagLength: 16 });
      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(encryptedText);
      decrypted = Buffer.concat([decrypted, decipher.final()]);
      return decrypted.toString();
    } else if (text.startsWith('cbc:')) {
      const parts = text.split(':');
      if (parts.length !== 3) throw new Error('Invalid CBC payload');
      const iv = Buffer.from(parts[1], 'hex');
      const encryptedText = Buffer.from(parts[2], 'hex');
      if (iv.length !== 16 || encryptedText.length === 0) throw new Error('Invalid CBC payload');
      console.warn('[Security] Decrypting legacy AES-256-CBC secret; re-save secret to upgrade to AES-256-GCM.');
      const decipher = crypto.createDecipheriv(CBC_ALGORITHM, key, iv);
      let decrypted = decipher.update(encryptedText);
      decrypted = Buffer.concat([decrypted, decipher.final()]);
      return decrypted.toString();
    } else if (text.includes(':')) {
      // Legacy implicit cbc
      const textParts = text.split(':');
      if (textParts.length === 2 && textParts[0].length === 32) {
        const iv = Buffer.from(textParts[0], 'hex');
        const encryptedText = Buffer.from(textParts[1], 'hex');
        if (iv.length !== 16 || encryptedText.length === 0) throw new Error('Invalid legacy CBC payload');
        console.warn('[Security] Decrypting legacy CBC secret; re-save secret to upgrade to AES-256-GCM.');
        const decipher = crypto.createDecipheriv(CBC_ALGORITHM, key, iv);
        let decrypted = decipher.update(encryptedText);
        decrypted = Buffer.concat([decrypted, decipher.final()]);
        return decrypted.toString();
      }
    }
  } catch (err) {
    console.error('Encryption decode failed:', err.message);
    return null; // Safe explicit failure
  }

  // Do NOT return raw text — if it doesn't match a known encrypted format, treat it as a decryption failure
  return null;
}

/**
 * Decrypts ciphertext payloads while permitting legacy plaintext values written before encryption was enforced.
 */
function decryptOrLegacy(text) {
  if (!text || typeof text !== 'string') return text;
  if (isEncryptedPayload(text)) {
    return decrypt(text);
  }
  return text;
}

module.exports = { encrypt, decrypt, decryptOrLegacy, isEncryptedPayload };
