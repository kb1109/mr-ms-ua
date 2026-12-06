const fs = require('fs');
const path = require('path');
const os = require('os');
const db = require('../config/db');
const { encryptBuffer } = require('./crypto');

const isReadOnlyFs = Boolean(process.env.VERCEL);

const backupDir = (process.env.BACKUP_DIR && path.isAbsolute(process.env.BACKUP_DIR))
  ? process.env.BACKUP_DIR
  : (isReadOnlyFs ? path.join(os.tmpdir(), 'ua-backups') : path.join(__dirname, '..', '..', 'backups'));

function ensureBackupDir() {
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
}

/**
 * Create an AES-256-GCM encrypted backup snapshot
 */
async function createEncryptedBackup() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFileName = `pageant_backup_${timestamp}.enc`;
  ensureBackupDir();
  const backupFilePath = path.join(backupDir, backupFileName);

  let rawBuffer;
  if (!db.isPostgres && db.rawSqlite) {
    const tempDbPath = path.join(backupDir, `temp_${Date.now()}.sqlite`);
    try {
      db.rawSqlite.prepare('VACUUM INTO ?').run(tempDbPath);
      rawBuffer = fs.readFileSync(tempDbPath);
    } finally {
      if (fs.existsSync(tempDbPath)) {
        try { fs.unlinkSync(tempDbPath); } catch (_) {}
      }
    }
  } else {
    const dump = {
      exportedAt: new Date().toISOString(),
      users: await db.all('SELECT * FROM users'),
      judges: await db.all('SELECT * FROM judges'),
      categories: await db.all('SELECT * FROM categories'),
      segments: await db.all('SELECT * FROM segments'),
      criteria: await db.all('SELECT * FROM criteria'),
      contestants: await db.all('SELECT * FROM contestants'),
      scores: await db.all('SELECT * FROM scores'),
      results: await db.all('SELECT * FROM results'),
      pageant_status: await db.all('SELECT * FROM pageant_status'),
      settings: await db.all('SELECT * FROM settings')
    };
    rawBuffer = Buffer.from(JSON.stringify(dump, null, 2), 'utf8');
  }

  const encryptedData = encryptBuffer(rawBuffer);
  fs.writeFileSync(backupFilePath, encryptedData);
  const stats = fs.statSync(backupFilePath);

  return {
    success: true,
    filename: backupFileName,
    path: backupFilePath,
    sizeBytes: stats.size,
    timestamp,
    createdAt: new Date().toISOString()
  };
}

/**
 * List available local/temp encrypted backups
 */
async function listBackups() {
  if (!fs.existsSync(backupDir)) {
    return [];
  }

  const files = fs.readdirSync(backupDir).filter(f => f.endsWith('.enc'));
  return files.map(file => {
    const fullPath = path.join(backupDir, file);
    const stats = fs.statSync(fullPath);
    return {
      filename: file,
      sizeBytes: stats.size,
      sizeFormatted: (stats.size / 1024).toFixed(2) + ' KB',
      createdAt: stats.birthtime ? stats.birthtime.toISOString() : stats.mtime.toISOString(),
      encrypted: true,
      algorithm: 'AES-256-GCM'
    };
  }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

module.exports = {
  createEncryptedBackup,
  listBackups
};
