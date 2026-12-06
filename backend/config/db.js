const path = require('path');
const fs = require('fs');

const pgConnectionString =
  !process.env.DB_PATH &&
  (process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL);

const isPostgres = Boolean(pgConnectionString);

/**
 * Translate SQLite-style `?` placeholders & `datetime('now')` to PostgreSQL syntax.
 */
function translateSqlToPg(sql) {
  let out = sql.replace(/datetime\(\s*'now'\s*\)/gi, "to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')");
  let idx = 1;
  let result = '';
  let inSingleQuote = false;

  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (ch === "'") {
      if (inSingleQuote && out[i + 1] === "'") {
        result += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      result += ch;
    } else if (ch === '?' && !inSingleQuote) {
      result += `$${idx++}`;
    } else {
      result += ch;
    }
  }
  return result;
}

if (isPostgres) {
  const { Pool, types } = require('@neondatabase/serverless');
  // Parse PostgreSQL BIGINT (COUNT, etc.) into JS integer
  types.setTypeParser(20, (val) => parseInt(val, 10));

  const pool = new Pool({ connectionString: pgConnectionString });

  function makePgExecutor(clientOrPool) {
    return {
      async get(sql, ...params) {
        const res = await clientOrPool.query(translateSqlToPg(sql), params);
        return res.rows[0] || null;
      },
      async all(sql, ...params) {
        const res = await clientOrPool.query(translateSqlToPg(sql), params);
        return res.rows;
      },
      async pluckGet(sql, ...params) {
        const res = await clientOrPool.query(translateSqlToPg(sql), params);
        if (!res.rows || res.rows.length === 0) return undefined;
        const firstKey = Object.keys(res.rows[0])[0];
        return res.rows[0][firstKey];
      },
      async run(sql, ...params) {
        let pgSql = translateSqlToPg(sql);
        const isInsert = /^\s*INSERT\s+INTO\b/i.test(pgSql);
        if (isInsert && !/\bRETURNING\b/i.test(pgSql)) {
          pgSql = pgSql.replace(/;\s*$/, '') + ' RETURNING id';
        }
        const res = await clientOrPool.query(pgSql, params);
        return {
          changes: res.rowCount || 0,
          lastInsertRowid: res.rows && res.rows[0] && res.rows[0].id !== undefined ? res.rows[0].id : null
        };
      },
      async exec(sql) {
        await clientOrPool.query(sql);
      }
    };
  }

  const rootExecutor = makePgExecutor(pool);
  let initPromise = null;

  async function importSnapshotIfAvailable(tx) {
    const snapshotPath = path.join(__dirname, '..', 'database', 'initialSeedSnapshot.json');
    if (!fs.existsSync(snapshotPath)) return false;

    const snap = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));

    for (const u of snap.users || []) {
      await tx.run(
        `INSERT INTO users (id, username, password_hash, full_name, role, is_active) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        u.id, u.username, u.password_hash, u.full_name, u.role, u.is_active
      );
    }
    for (const j of snap.judges || []) {
      await tx.run(
        `INSERT INTO judges (id, user_id, title, bio) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        j.id, j.user_id, j.title || '', j.bio || ''
      );
    }
    for (const cat of snap.categories || []) {
      await tx.run(
        `INSERT INTO categories (id, code, name, description, is_active, display_order) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        cat.id, cat.code, cat.name, cat.description || '', cat.is_active ?? 1, cat.display_order ?? 1
      );
      await tx.run(
        `INSERT INTO pageant_status (category_id, is_verified, is_finalized) VALUES (?, 0, 0) ON CONFLICT (category_id) DO NOTHING`,
        cat.id
      );
    }
    for (const jca of snap.judge_category_assignments || []) {
      await tx.run(
        `INSERT INTO judge_category_assignments (judge_id, category_id) VALUES (?, ?) ON CONFLICT (judge_id, category_id) DO NOTHING`,
        jca.judge_id, jca.category_id
      );
    }
    for (const seg of snap.segments || []) {
      await tx.run(
        `INSERT INTO segments (id, category_id, name, description, weight_percent, display_order, is_active, is_open, round_stage) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        seg.id, seg.category_id, seg.name, seg.description || '', seg.weight_percent, seg.display_order, seg.is_active ?? 1, seg.is_open ?? 1, seg.round_stage || 'coronation'
      );
    }
    for (const cr of snap.criteria || []) {
      await tx.run(
        `INSERT INTO criteria (id, category_id, segment_id, name, description, weight_percent, min_score, max_score, display_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        cr.id, cr.category_id, cr.segment_id, cr.name, cr.description || '', cr.weight_percent, cr.min_score, cr.max_score, cr.display_order
      );
    }
    for (const con of snap.contestants || []) {
      await tx.run(
        `INSERT INTO contestants (id, category_id, candidate_number, full_name, department, photo_url, biography, is_finalist) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        con.id, con.category_id, con.candidate_number, con.full_name, con.department, con.photo_url || '/assets/placeholder-contestant.jpg', con.biography || '', con.is_finalist ?? 0
      );
    }
    for (const st of snap.settings || []) {
      await tx.run(
        `INSERT INTO settings (setting_key, setting_value, description) VALUES (?, ?, ?) ON CONFLICT (setting_key) DO NOTHING`,
        st.setting_key, st.setting_value, st.description || ''
      );
    }

    // Advance PostgreSQL SERIAL sequences past imported explicit IDs
    for (const tbl of ['users', 'judges', 'categories', 'judge_category_assignments', 'segments', 'criteria', 'contestants', 'pageant_status', 'settings']) {
      await tx.exec(`SELECT setval(pg_get_serial_sequence('${tbl}', 'id'), COALESCE((SELECT MAX(id) FROM ${tbl}), 1), true)`);
    }

    await tx.run(
      `INSERT INTO audit_logs (username, action, details, timestamp) VALUES ('SYSTEM', 'CLOUD_BOOTSTRAP', 'Initialized Neon Postgres database for Mr. & Ms. UA 2027.', ?)`,
      new Date().toISOString()
    );
    return true;
  }

  async function transaction(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const res = await fn(makePgExecutor(client));
      await client.query('COMMIT');
      return res;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  function ensureInitialized() {
    if (!initPromise) {
      initPromise = (async () => {
        const schemaPgPath = path.join(__dirname, '..', 'database', 'schema.pg.sql');
        const schemaSql = fs.readFileSync(schemaPgPath, 'utf8');
        await pool.query(schemaSql);

        const countRow = await rootExecutor.get('SELECT COUNT(*) as c FROM categories');
        if (!countRow || countRow.c === 0) {
          const imported = await transaction((tx) => importSnapshotIfAvailable(tx));
          if (!imported) {
            const seed = require('../database/seed');
            await seed();
          }
        }
      })().catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    return initPromise;
  }

  module.exports = {
    isPostgres: true,
    isConfigured: true,
    ...rootExecutor,
    transaction,
    ensureInitialized,
    async close() {
      await pool.end();
    }
  };
} else if (process.env.VERCEL) {
  // Vercel environment without DATABASE_URL/POSTGRES_URL attached yet: fail gracefully on /api calls instead of crashing on better-sqlite3
  const missingDbMsg = 'Cloud database not configured yet. Connect Neon Postgres in Vercel Dashboard -> Storage (sets DATABASE_URL), then redeploy.';
  const failDb = async () => { throw new Error(missingDbMsg); };
  module.exports = {
    isPostgres: true,
    isConfigured: false,
    get: failDb,
    all: failDb,
    pluckGet: failDb,
    run: failDb,
    exec: failDb,
    transaction: failDb,
    ensureInitialized: failDb,
    async close() {}
  };
} else {
  // Local SQLite Mode (Desktop App / Offline / Automated Tests)
  let Database;
  try {
    Database = require('better-sqlite3');
  } catch (_) {
    Database = require(path.resolve(__dirname, '..', '..', '..', 'node_modules', 'better-sqlite3'));
  }

  const defaultDbPath = path.join(__dirname, '..', 'database', 'pageant.sqlite');
  const dbFilePath = (process.env.DB_PATH && path.isAbsolute(process.env.DB_PATH))
    ? process.env.DB_PATH
    : defaultDbPath;

  const dbDir = path.dirname(dbFilePath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  const sqlite = new Database(dbFilePath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');

  const schemaPath = path.join(__dirname, '..', 'database', 'schema.sql');
  if (fs.existsSync(schemaPath)) {
    sqlite.exec(fs.readFileSync(schemaPath, 'utf8'));
  }

  // Idempotent schema migrations
  const criteriaCols = sqlite.prepare('PRAGMA table_info(criteria)').all();
  if (!criteriaCols.some(col => col.name === 'segment_id')) {
    sqlite.exec('ALTER TABLE criteria ADD COLUMN segment_id INTEGER REFERENCES segments(id) ON DELETE CASCADE;');
  }
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_criteria_segment ON criteria(segment_id);');

  const segmentCols = sqlite.prepare('PRAGMA table_info(segments)').all();
  if (!segmentCols.some(col => col.name === 'is_open')) {
    sqlite.exec('ALTER TABLE segments ADD COLUMN is_open INTEGER DEFAULT 1 NOT NULL;');
  }
  if (!segmentCols.some(col => col.name === 'round_stage')) {
    sqlite.exec("ALTER TABLE segments ADD COLUMN round_stage VARCHAR(20) DEFAULT 'coronation' NOT NULL;");
  }

  const contestantCols = sqlite.prepare('PRAGMA table_info(contestants)').all();
  if (!contestantCols.some(col => col.name === 'is_finalist')) {
    sqlite.exec('ALTER TABLE contestants ADD COLUMN is_finalist INTEGER DEFAULT 0 NOT NULL;');
  }

  const scoreCols = sqlite.prepare('PRAGMA table_info(scores)').all();
  if (!scoreCols.some(col => col.name === 'is_encoded')) {
    sqlite.exec('ALTER TABLE scores ADD COLUMN is_encoded INTEGER DEFAULT 0 NOT NULL;');
  }

  // Upgrade legacy Mrs. UA / 2026 branding to Mr. & Ms. UA 2027 idempotently
  sqlite.prepare("UPDATE categories SET code = 'MS_UA', name = 'Ms. UA 2027' WHERE code = 'MRS_UA'").run();
  sqlite.prepare("UPDATE categories SET name = 'Ms. UA 2027' WHERE code = 'MS_UA' AND name LIKE '%2026%'").run();
  sqlite.prepare("UPDATE categories SET name = 'Mr. UA 2027' WHERE code = 'MR_UA' AND name LIKE '%2026%'").run();
  sqlite.prepare("UPDATE settings SET setting_value = 'Mr. & Ms. UA 2027' WHERE setting_key = 'pageant_name' AND setting_value LIKE '%Mrs%'").run();

  // Migrate legacy criteria without a segment into 1:1 segments preserving weights
  const orphanCriteria = sqlite.prepare(
    'SELECT * FROM criteria WHERE segment_id IS NULL ORDER BY category_id ASC, display_order ASC, id ASC'
  ).all();

  if (orphanCriteria.length > 0) {
    sqlite.transaction(() => {
      const insertSeg = sqlite.prepare(
        'INSERT INTO segments (category_id, name, description, weight_percent, display_order, is_active, is_open) VALUES (?, ?, ?, ?, ?, 1, 1)'
      );
      const attachCrit = sqlite.prepare(
        'UPDATE criteria SET segment_id = ?, weight_percent = ?, display_order = ? WHERE id = ?'
      );

      const byCat = new Map();
      for (const cr of orphanCriteria) {
        if (!byCat.has(cr.category_id)) byCat.set(cr.category_id, []);
        byCat.get(cr.category_id).push(cr);
      }

      for (const [catId, list] of byCat.entries()) {
        const existingSeg = sqlite.prepare('SELECT id FROM segments WHERE category_id = ? ORDER BY display_order ASC LIMIT 1').get(catId);
        if (existingSeg) {
          for (const cr of list) {
            attachCrit.run(existingSeg.id, cr.weight_percent, cr.display_order, cr.id);
          }
        } else {
          list.forEach((cr, idx) => {
            const segRes = insertSeg.run(catId, cr.name, cr.description || '', cr.weight_percent, cr.display_order || (idx + 1));
            attachCrit.run(segRes.lastInsertRowid, 100.0, 1, cr.id);
          });
        }
      }
    })();
  }

  const sqliteExecutor = {
    async get(sql, ...params) {
      return sqlite.prepare(sql).get(...params) || null;
    },
    async all(sql, ...params) {
      return sqlite.prepare(sql).all(...params);
    },
    async pluckGet(sql, ...params) {
      return sqlite.prepare(sql).pluck().get(...params);
    },
    async run(sql, ...params) {
      const res = sqlite.prepare(sql).run(...params);
      return {
        changes: res.changes,
        lastInsertRowid: res.lastInsertRowid
      };
    },
    async exec(sql) {
      sqlite.exec(sql);
    }
  };

  // Serialize async transactions on single SQLite connection to avoid overlapping BEGIN
  let txLock = Promise.resolve();
  function transaction(fn) {
    const runTx = async () => {
      sqlite.exec('BEGIN');
      try {
        const res = await fn(sqliteExecutor);
        sqlite.exec('COMMIT');
        return res;
      } catch (err) {
        try { sqlite.exec('ROLLBACK'); } catch (_) {}
        throw err;
      }
    };
    const next = txLock.then(runTx, runTx);
    txLock = next.catch(() => {});
    return next;
  }

  module.exports = {
    isPostgres: false,
    isConfigured: true,
    rawSqlite: sqlite,
    prepare: (...args) => sqlite.prepare(...args),
    ...sqliteExecutor,
    transaction,
    async ensureInitialized() {
      return true;
    },
    async close() {
      sqlite.close();
    }
  };
}
