-- Mr. & Ms. UA 2027 Pageant Tabulation System
-- SQLite Schema (Portable to MySQL / MariaDB with minor type syntax mapping)

PRAGMA foreign_keys = ON;

-- 1. Users Table
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    role VARCHAR(20) NOT NULL CHECK(role IN ('admin', 'judge', 'tabulator')),
    is_active INTEGER DEFAULT 1 NOT NULL,
    failed_login_attempts INTEGER DEFAULT 0 NOT NULL,
    locked_until DATETIME DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 2. Judges Table
CREATE TABLE IF NOT EXISTS judges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL,
    title VARCHAR(100) DEFAULT '',
    bio TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 3. Categories Table
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code VARCHAR(20) UNIQUE NOT NULL, -- 'MR_UA', 'MS_UA'
    name VARCHAR(100) NOT NULL,
    description TEXT DEFAULT '',
    is_active INTEGER DEFAULT 1 NOT NULL,
    display_order INTEGER DEFAULT 1 NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 4. Judge-Category Assignments Table
CREATE TABLE IF NOT EXISTS judge_category_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    judge_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (judge_id, category_id),
    FOREIGN KEY (judge_id) REFERENCES judges(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
);

-- 4b. Segments Table (Per-Segment Judging Rounds per Category)
CREATE TABLE IF NOT EXISTS segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL,
    name VARCHAR(100) NOT NULL,
    description TEXT DEFAULT '',
    weight_percent REAL NOT NULL,
    display_order INTEGER DEFAULT 1 NOT NULL,
    is_active INTEGER DEFAULT 1 NOT NULL,
    is_open INTEGER DEFAULT 1 NOT NULL,
    round_stage VARCHAR(20) DEFAULT 'coronation' NOT NULL, -- 'pre_pageant', 'coronation', 'final_four'
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
);

-- 5. Criteria Table (Belongs to a Segment within a Category)
CREATE TABLE IF NOT EXISTS criteria (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL,
    segment_id INTEGER DEFAULT NULL,
    name VARCHAR(100) NOT NULL,
    description TEXT DEFAULT '',
    weight_percent REAL NOT NULL,
    min_score REAL DEFAULT 0.0 NOT NULL,
    max_score REAL DEFAULT 100.0 NOT NULL,
    display_order INTEGER DEFAULT 1 NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE,
    FOREIGN KEY (segment_id) REFERENCES segments(id) ON DELETE CASCADE
);

-- 6. Contestants Table
CREATE TABLE IF NOT EXISTS contestants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL,
    candidate_number INTEGER NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    department VARCHAR(150) NOT NULL,
    photo_url VARCHAR(255) DEFAULT '/assets/placeholder-contestant.jpg',
    biography TEXT DEFAULT '',
    is_finalist INTEGER DEFAULT 0 NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (category_id, candidate_number),
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
);

-- 7. Scores Table
CREATE TABLE IF NOT EXISTS scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    judge_id INTEGER NOT NULL,
    contestant_id INTEGER NOT NULL,
    criterion_id INTEGER NOT NULL,
    score REAL NOT NULL,
    encrypted_notes TEXT DEFAULT NULL,
    is_locked INTEGER DEFAULT 1 NOT NULL,
    is_encoded INTEGER DEFAULT 0 NOT NULL,
    integrity_hash VARCHAR(64) NOT NULL,
    submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (judge_id, contestant_id, criterion_id),
    FOREIGN KEY (judge_id) REFERENCES judges(id) ON DELETE CASCADE,
    FOREIGN KEY (contestant_id) REFERENCES contestants(id) ON DELETE CASCADE,
    FOREIGN KEY (criterion_id) REFERENCES criteria(id) ON DELETE CASCADE
);

-- 8. Pageant Verification & Finalization Status
CREATE TABLE IF NOT EXISTS pageant_status (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER UNIQUE NOT NULL,
    is_verified INTEGER DEFAULT 0 NOT NULL,
    verified_by INTEGER DEFAULT NULL,
    verified_at DATETIME DEFAULT NULL,
    is_finalized INTEGER DEFAULT 0 NOT NULL,
    finalized_by INTEGER DEFAULT NULL,
    finalized_at DATETIME DEFAULT NULL,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE,
    FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (finalized_by) REFERENCES users(id) ON DELETE SET NULL
);

-- 9. Results Table
CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL,
    contestant_id INTEGER NOT NULL,
    final_aggregate_score REAL NOT NULL,
    rank INTEGER NOT NULL,
    tie_status VARCHAR(20) DEFAULT 'NONE',
    is_complete INTEGER DEFAULT 1 NOT NULL,
    breakdown_json TEXT NOT NULL,
    integrity_hash VARCHAR(64) NOT NULL,
    computed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (category_id, contestant_id),
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE,
    FOREIGN KEY (contestant_id) REFERENCES contestants(id) ON DELETE CASCADE
);

-- 10. Audit Logs Table
CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER DEFAULT NULL,
    username VARCHAR(50) DEFAULT 'SYSTEM',
    ip_address VARCHAR(45) DEFAULT '127.0.0.1',
    action VARCHAR(100) NOT NULL,
    details TEXT DEFAULT '',
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- 11. System Settings Table
CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    setting_key VARCHAR(50) UNIQUE NOT NULL,
    setting_value TEXT NOT NULL,
    description TEXT DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for performance and quick lookups
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_scores_judge ON scores(judge_id);
CREATE INDEX IF NOT EXISTS idx_scores_contestant ON scores(contestant_id);
CREATE INDEX IF NOT EXISTS idx_results_category_rank ON results(category_id, rank);
CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp);
CREATE INDEX IF NOT EXISTS idx_contestants_category ON contestants(category_id);
CREATE INDEX IF NOT EXISTS idx_segments_category ON segments(category_id);
CREATE INDEX IF NOT EXISTS idx_criteria_category ON criteria(category_id);
