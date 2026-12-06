const crypto = require('crypto');

// Algorithm specifications
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

/**
 * Get or derive 32-byte encryption key from environment or fallback
 */
function getEncryptionKey() {
  const envKey = process.env.AES_ENCRYPTION_KEY || 'ua_2026_default_secret_encryption_key_32bytes!';
  if (envKey.length === 64 && /^[0-9a-fA-F]+$/.test(envKey)) {
    return Buffer.from(envKey, 'hex');
  }
  // Derive 32 bytes using SHA-256 if not a 64-char hex string
  return crypto.createHash('sha256').update(envKey).digest();
}

/**
 * Encrypt a text string using AES-256-GCM
 * Returns payload formatted as: iv:authTag:ciphertext (hex)
 */
function encrypt(text) {
  if (text === null || text === undefined || text === '') {
    return null;
  }
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');

  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

/**
 * Decrypt an AES-256-GCM encrypted string
 */
function decrypt(payload) {
  if (!payload || typeof payload !== 'string' || !payload.includes(':')) {
    return payload; // return as-is if not valid encrypted payload
  }
  try {
    const parts = payload.split(':');
    if (parts.length !== 3) return payload;

    const [ivHex, authTagHex, encryptedHex] = parts;
    const key = getEncryptionKey();
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (err) {
    console.error('Decryption failed:', err.message);
    return '[Encrypted Content - Decryption Error]';
  }
}

/**
 * Encrypt Buffer/Data for Backups
 */
function encryptBuffer(buffer) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // Format: [16 bytes IV][16 bytes AuthTag][Ciphertext]
  return Buffer.concat([iv, authTag, encrypted]);
}

/**
 * Decrypt Buffer/Data for Backups
 */
function decryptBuffer(encryptedBuffer) {
  if (encryptedBuffer.length < IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error('Invalid encrypted buffer format');
  }
  const key = getEncryptionKey();
  const iv = encryptedBuffer.subarray(0, IV_LENGTH);
  const authTag = encryptedBuffer.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = encryptedBuffer.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * Compute SHA-256 score integrity hash
 */
function computeScoreHash(judgeId, contestantId, criterionId, scoreValue, submittedAt) {
  const raw = `${judgeId}:${contestantId}:${criterionId}:${parseFloat(scoreValue).toFixed(2)}:${submittedAt}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Verify Score Integrity Hash
 */
function verifyScoreIntegrity(scoreRow) {
  const computed = computeScoreHash(
    scoreRow.judge_id,
    scoreRow.contestant_id,
    scoreRow.criterion_id,
    scoreRow.score,
    scoreRow.submitted_at
  );
  return computed === scoreRow.integrity_hash;
}

/**
 * Compute SHA-256 for a final contestant result row
 */
function computeResultHash(categoryId, contestantId, rank, aggregateScore, computedAt) {
  const raw = `${categoryId}:${contestantId}:${rank}:${parseFloat(aggregateScore).toFixed(4)}:${computedAt}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Compute SHA-256 export integrity hash
 */
function computeDataHash(data) {
  const str = typeof data === 'string' ? data : JSON.stringify(data);
  return crypto.createHash('sha256').update(str).digest('hex');
}

module.exports = {
  encrypt,
  decrypt,
  encryptBuffer,
  decryptBuffer,
  computeScoreHash,
  verifyScoreIntegrity,
  computeResultHash,
  computeDataHash
};
