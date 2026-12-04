const crypto = require('crypto');

const DEFAULT_ITERATIONS = 600000;
const MAX_PASSWORD_LENGTH = 1024;
const MAX_ITERATIONS = 2000000;

function hashPassword(password, iterations = DEFAULT_ITERATIONS) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 64, 'sha512').toString('hex');
  // Store iterations in the format so we can change it later without breaking old hashes
  return `${salt}:${iterations}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!password || typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH) return false;
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');

  let salt, iterations, hash;

  if (parts.length === 3) {
    // New format: salt:iterations:hash
    salt = parts[0];
    iterations = Number(parts[1]);
    hash = parts[2];
  } else if (parts.length === 2) {
    // Legacy format: salt:hash
    salt = parts[0];
    iterations = 1000; // Assume legacy 1000 iterations for pre-migration users
    hash = parts[1];
  } else {
    return false;
  }

  if (!salt || !hash || !/^[0-9a-fA-F]{128}$/.test(hash)) return false;
  if (!Number.isInteger(iterations) || iterations <= 0 || iterations > MAX_ITERATIONS) return false;

  const verifyHash = crypto.pbkdf2Sync(password, salt, iterations, 64, 'sha512');
  const storedHashBuffer = Buffer.from(hash, 'hex');

  if (verifyHash.length !== storedHashBuffer.length) return false;
  return crypto.timingSafeEqual(verifyHash, storedHashBuffer);
}

function needsRehash(storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length === 2) return true;
  if (parts.length === 3) {
    const iterations = Number(parts[1]);
    return !Number.isInteger(iterations) || iterations < DEFAULT_ITERATIONS;
  }
  return false;
}

/**
 * Fast, salted HMAC-SHA256 verification for high-entropy agent enrollment tokens.
 * Avoids blocking the event loop with PBKDF2 when verifying agent Bearer/socket tokens.
 */
function hashAgentToken(token) {
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = crypto.createHmac('sha256', salt).update(token).digest('hex');
  return `sha256:${salt}:${digest}`;
}

function verifyAgentToken(token, storedHash) {
  if (!token || typeof token !== 'string' || token.length > MAX_PASSWORD_LENGTH) return false;
  if (!storedHash || typeof storedHash !== 'string') return false;

  if (storedHash.startsWith('sha256:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, digestHex] = parts;
    if (!salt || !/^[0-9a-fA-F]{64}$/.test(digestHex)) return false;

    const expected = crypto.createHmac('sha256', salt).update(token).digest();
    const actual = Buffer.from(digestHex, 'hex');
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  }

  // Backward compatibility for legacy PBKDF2-hashed agent tokens
  return verifyPassword(token, storedHash);
}

module.exports = {
  hashPassword,
  verifyPassword,
  needsRehash,
  hashAgentToken,
  verifyAgentToken,
};
