const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { EVENT_INFO, OFFICIAL_DEPARTMENTS, seedSegmentsForCategory } = require('./ua2027Config');

async function resetTablesForSeed() {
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
  } else {
    for (const tbl of ['users', 'judges', 'categories', 'judge_category_assignments', 'segments', 'criteria', 'contestants', 'scores', 'pageant_status', 'results', 'audit_logs', 'settings']) {
      await db.exec(`SELECT setval(pg_get_serial_sequence('${tbl}', 'id'), 1, false);`);
    }
  }
}

async function seed() {
  console.log('--- Starting Mr. & Ms. UA 2027 Database Seeding ---');

  const saltRounds = 12;
  await resetTablesForSeed();
  console.log('Cleared existing records.');

  const adminHash = await bcrypt.hash('AdminPass123!', saltRounds);
  const judgeHash = await bcrypt.hash('JudgePass123!', saltRounds);
  const tabulatorHash = await bcrypt.hash('TabulatorPass123!', saltRounds);

  const insertUserSql = `INSERT INTO users (username, password_hash, full_name, role, is_active) VALUES (?, ?, ?, ?, ?)`;
  await db.run(insertUserSql, 'admin', adminHash, 'Dean Patricia Reyes (Admin)', 'admin', 1);
  const j1User = await db.run(insertUserSql, 'judge1', judgeHash, 'Judge Maria Santos', 'judge', 1);
  const j2User = await db.run(insertUserSql, 'judge2', judgeHash, 'Judge Roberto Cruz', 'judge', 1);
  const j3User = await db.run(insertUserSql, 'judge3', judgeHash, 'Judge Dr. Catherine David', 'judge', 1);
  await db.run(insertUserSql, 'tabulator', tabulatorHash, 'Tabulator Mark Villanueva', 'tabulator', 1);

  const judge1 = await db.run('INSERT INTO judges (user_id, title, bio) VALUES (?, ?, ?)', j1User.lastInsertRowid, 'College Dean & Cultural Director', 'Over 15 years evaluating university academic and cultural events.');
  const judge2 = await db.run('INSERT INTO judges (user_id, title, bio) VALUES (?, ?, ?)', j2User.lastInsertRowid, 'Fashion & Creative Stage Director', 'Renowned regional stylist, visual consultant, and runway coach.');
  const judge3 = await db.run('INSERT INTO judges (user_id, title, bio) VALUES (?, ?, ?)', j3User.lastInsertRowid, 'UA Alumni Association President', 'Distinguished alumnus and community leadership advocate.');

  const catMr = await db.run('INSERT INTO categories (code, name, description, is_active, display_order) VALUES (?, ?, ?, 1, ?)', 'MR_UA', 'Mr. UA 2027', 'Search for the Ambassador of Elegance, Confidence, and Excellence', 1);
  const catMs = await db.run('INSERT INTO categories (code, name, description, is_active, display_order) VALUES (?, ?, ?, 1, ?)', 'MS_UA', 'Ms. UA 2027', 'Search for the Ambassadress of Elegance, Confidence, and Excellence', 2);

  const mrCatId = catMr.lastInsertRowid;
  const msCatId = catMs.lastInsertRowid;

  for (const jId of [judge1.lastInsertRowid, judge2.lastInsertRowid, judge3.lastInsertRowid]) {
    await db.run('INSERT INTO judge_category_assignments (judge_id, category_id) VALUES (?, ?)', jId, mrCatId);
    await db.run('INSERT INTO judge_category_assignments (judge_id, category_id) VALUES (?, ?)', jId, msCatId);
  }

  await seedSegmentsForCategory(db, mrCatId);
  await seedSegmentsForCategory(db, msCatId);
  console.log('Seeded 2027 UA Pre-Pageant (50%), Coronation Night (50%), and Final Four Q&A (Reset to 0) segments & criteria.');

  const mrNames = [
    'Julian David', 'Ethan Morales', 'Angelo Reyes', 'Gabriel Santos', 'Christian Torres',
    'Rafael Mendoza', 'Miguel Bautista', 'Daniel Navarro', 'Joshua Ramos', 'Lorenzo Aquino'
  ];
  const msNames = [
    'Sophia Lopez', 'Beatrice Mendoza', 'Alyssa Fernandez', 'Camille Ramos', 'Danielle Garcia',
    'Clarisse Villanueva', 'Isabella Pangilinan', 'Marielle Ocampo', 'Katrina Pascual', 'Hannah Tolentino'
  ];

  for (let idx = 0; idx < OFFICIAL_DEPARTMENTS.length; idx++) {
    const dept = OFFICIAL_DEPARTMENTS[idx];
    const mrPhoto = `/assets/mr_candidate_${(idx % 5) + 1}.svg`;
    const msPhoto = `/assets/mrs_candidate_${(idx % 5) + 1}.svg`;
    await db.run(
      'INSERT INTO contestants (category_id, candidate_number, full_name, department, photo_url, biography) VALUES (?, ?, ?, ?, ?, ?)',
      mrCatId, idx + 1, mrNames[idx], dept, mrPhoto, `Official Mr. UA 2027 representative of ${dept}.`
    );
    await db.run(
      'INSERT INTO contestants (category_id, candidate_number, full_name, department, photo_url, biography) VALUES (?, ?, ?, ?, ?, ?)',
      msCatId, idx + 1, msNames[idx], dept, msPhoto, `Official Ms. UA 2027 representative of ${dept}.`
    );
  }

  console.log('Seeded 10 Mr. UA 2027 and 10 Ms. UA 2027 candidates across all 10 UA departments.');

  await db.run('INSERT INTO pageant_status (category_id, is_verified, is_finalized) VALUES (?, 0, 0)', mrCatId);
  await db.run('INSERT INTO pageant_status (category_id, is_verified, is_finalized) VALUES (?, 0, 0)', msCatId);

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
     VALUES ('SYSTEM', 'DATABASE_SEED', 'Seeded Mr. & Ms. UA 2027 database with 10 departments, Pre-Pageant, Coronation, and Final Four Q&A.', ?)`,
    new Date().toISOString()
  );

  console.log('Database seeded successfully for Mr. & Ms. UA 2027!');
}

if (require.main === module) {
  db.ensureInitialized()
    .then(() => seed())
    .then(() => process.exit(0))
    .catch(err => {
      console.error('Seeding error:', err);
      process.exit(1);
    });
}

module.exports = seed;
