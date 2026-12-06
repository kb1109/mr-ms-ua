/**
 * Mr. & Ms. UA 2027 - Production Turnover & Clean Database Reset Script
 */

const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { EVENT_INFO, seedSegmentsForCategory } = require('./ua2027Config');

async function turnover() {
  console.log('================================================================');
  console.log(' UNIVERSITY OF THE ASSUMPTION');
  console.log(' MR. & MS. UA 2027 - PRODUCTION TURNOVER DATABASE RESET');
  console.log('================================================================');

  await db.exec(`
    DELETE FROM scores;
    DELETE FROM results;
    DELETE FROM pageant_status;
    DELETE FROM judge_category_assignments;
    DELETE FROM criteria;
    DELETE FROM segments;
    DELETE FROM contestants;
    DELETE FROM judges;
    DELETE FROM audit_logs;
    DELETE FROM users;
    DELETE FROM categories;
    DELETE FROM settings;
  `);

  if (!db.isPostgres) {
    await db.exec('DELETE FROM sqlite_sequence;');
  }

  const adminHash = await bcrypt.hash('AdminPass123!', 12);
  await db.run(
    `INSERT INTO users (username, password_hash, full_name, role, is_active, failed_login_attempts, locked_until)
     VALUES (?, ?, ?, ?, 1, 0, NULL)`,
    'admin', adminHash, 'Pageant Committee Administrator', 'admin'
  );

  const catMr = await db.run(
    'INSERT INTO categories (code, name, description, is_active, display_order) VALUES (?, ?, ?, 1, ?)',
    'MR_UA', 'Mr. UA 2027', 'Search for the Ambassador of Elegance, Confidence, and Excellence', 1
  );
  const catMs = await db.run(
    'INSERT INTO categories (code, name, description, is_active, display_order) VALUES (?, ?, ?, 1, ?)',
    'MS_UA', 'Ms. UA 2027', 'Search for the Ambassadress of Elegance, Confidence, and Excellence', 2
  );

  await seedSegmentsForCategory(db, catMr.lastInsertRowid);
  await seedSegmentsForCategory(db, catMs.lastInsertRowid);

  await db.run('INSERT INTO pageant_status (category_id, is_verified, is_finalized) VALUES (?, 0, 0)', catMr.lastInsertRowid);
  await db.run('INSERT INTO pageant_status (category_id, is_verified, is_finalized) VALUES (?, 0, 0)', catMs.lastInsertRowid);

  const settings = [
    ['pageant_name', EVENT_INFO.title, 'Official title of the university pageant event'],
    ['institution_name', EVENT_INFO.institution, 'Host institution name'],
    ['venue', EVENT_INFO.venue, 'Coronation Night venue'],
    ['event_datetime', EVENT_INFO.dateTime, 'Official Coronation Night date and time'],
    ['tagline', EVENT_INFO.tagline, 'Official pageant motto'],
    ['tie_break_strategy', 'criterion_priority', 'Automatic tie-breaking rule: highest-weighted criteria descending']
  ];
  for (const [k, v, d] of settings) {
    await db.run('INSERT INTO settings (setting_key, setting_value, description) VALUES (?, ?, ?)', k, v, d);
  }

  await db.run(
    `INSERT INTO audit_logs (username, action, details, timestamp)
     VALUES ('SYSTEM', 'SYSTEM_TURNOVER', 'Production database initialized for Mr. & Ms. UA 2027.', ?)`,
    new Date().toISOString()
  );

  console.log('DATABASE IS NOW 100% CLEAN AND READY FOR MR. & MS. UA 2027');
}

if (require.main === module) {
  db.ensureInitialized()
    .then(() => turnover())
    .then(() => process.exit(0))
    .catch(err => {
      console.error('Turnover reset error:', err);
      process.exit(1);
    });
}

module.exports = turnover;
