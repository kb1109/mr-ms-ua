-- Mr. & Ms. UA 2027 Pageant Tabulation System
-- PostgreSQL Schema (for Neon Postgres / Vercel)

CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    role VARCHAR(20) NOT NULL CHECK(role IN ('admin', 'judge', 'tabulator')),
    is_active INTEGER DEFAULT 1 NOT NULL,
    failed_login_attempts INTEGER DEFAULT 0 NOT NULL,
    locked_until TEXT DEFAULT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS judges (
    id SERIAL PRIMARY KEY,
    user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(100) DEFAULT '',
    bio TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY,
    code VARCHAR(20) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    description TEXT DEFAULT '',
    is_active INTEGER DEFAULT 1 NOT NULL,
    display_order INTEGER DEFAULT 1 NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS judge_category_assignments (
    id SERIAL PRIMARY KEY,
    judge_id INTEGER NOT NULL REFERENCES judges(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (judge_id, category_id)
);

CREATE TABLE IF NOT EXISTS segments (
    id SERIAL PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    description TEXT DEFAULT '',
    weight_percent DOUBLE PRECISION NOT NULL,
    display_order INTEGER DEFAULT 1 NOT NULL,
    is_active INTEGER DEFAULT 1 NOT NULL,
    is_open INTEGER DEFAULT 1 NOT NULL,
    round_stage VARCHAR(20) DEFAULT 'coronation' NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS criteria (
    id SERIAL PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    segment_id INTEGER DEFAULT NULL REFERENCES segments(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    description TEXT DEFAULT '',
    weight_percent DOUBLE PRECISION NOT NULL,
    min_score DOUBLE PRECISION DEFAULT 0.0 NOT NULL,
    max_score DOUBLE PRECISION DEFAULT 100.0 NOT NULL,
    display_order INTEGER DEFAULT 1 NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS contestants (
    id SERIAL PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    candidate_number INTEGER NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    department VARCHAR(150) NOT NULL,
    photo_url TEXT DEFAULT '/assets/placeholder-contestant.jpg',
    biography TEXT DEFAULT '',
    is_finalist INTEGER DEFAULT 0 NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (category_id, candidate_number)
);

CREATE TABLE IF NOT EXISTS scores (
    id SERIAL PRIMARY KEY,
    judge_id INTEGER NOT NULL REFERENCES judges(id) ON DELETE CASCADE,
    contestant_id INTEGER NOT NULL REFERENCES contestants(id) ON DELETE CASCADE,
    criterion_id INTEGER NOT NULL REFERENCES criteria(id) ON DELETE CASCADE,
    score DOUBLE PRECISION NOT NULL,
    encrypted_notes TEXT DEFAULT NULL,
    is_locked INTEGER DEFAULT 1 NOT NULL,
    is_encoded INTEGER DEFAULT 0 NOT NULL,
    integrity_hash VARCHAR(64) NOT NULL,
    submitted_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (judge_id, contestant_id, criterion_id)
);

CREATE TABLE IF NOT EXISTS pageant_status (
    id SERIAL PRIMARY KEY,
    category_id INTEGER UNIQUE NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    is_verified INTEGER DEFAULT 0 NOT NULL,
    verified_by INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
    verified_at TEXT DEFAULT NULL,
    is_finalized INTEGER DEFAULT 0 NOT NULL,
    finalized_by INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
    finalized_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS results (
    id SERIAL PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    contestant_id INTEGER NOT NULL REFERENCES contestants(id) ON DELETE CASCADE,
    final_aggregate_score DOUBLE PRECISION NOT NULL,
    rank INTEGER NOT NULL,
    tie_status VARCHAR(30) DEFAULT 'NONE',
    is_complete INTEGER DEFAULT 1 NOT NULL,
    breakdown_json TEXT NOT NULL,
    integrity_hash VARCHAR(64) NOT NULL,
    computed_at TEXT NOT NULL,
    UNIQUE (category_id, contestant_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id SERIAL PRIMARY KEY,
    user_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
    username VARCHAR(50) DEFAULT 'SYSTEM',
    ip_address VARCHAR(45) DEFAULT '127.0.0.1',
    action VARCHAR(100) NOT NULL,
    details TEXT DEFAULT '',
    timestamp TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
    id SERIAL PRIMARY KEY,
    setting_key VARCHAR(50) UNIQUE NOT NULL,
    setting_value TEXT NOT NULL,
    description TEXT DEFAULT '',
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_scores_judge ON scores(judge_id);
CREATE INDEX IF NOT EXISTS idx_scores_contestant ON scores(contestant_id);
CREATE INDEX IF NOT EXISTS idx_results_category_rank ON results(category_id, rank);
CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp);
CREATE INDEX IF NOT EXISTS idx_contestants_category ON contestants(category_id);
CREATE INDEX IF NOT EXISTS idx_segments_category ON segments(category_id);
CREATE INDEX IF NOT EXISTS idx_criteria_category ON criteria(category_id);
CREATE INDEX IF NOT EXISTS idx_criteria_segment ON criteria(segment_id);
