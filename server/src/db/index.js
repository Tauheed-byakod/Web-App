import '../config.js';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schema } from './schema.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
export const uploadDir = path.resolve(root, process.env.UPLOAD_DIR || 'uploads');
const rawDbPath = process.env.DATABASE_PATH || 'data/civicgaps.sqlite';
const dbPath = rawDbPath === ':memory:' ? ':memory:' : path.resolve(root, rawDbPath);
if (dbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}
fs.mkdirSync(uploadDir, { recursive: true });

export const DEFAULT_DEPARTMENTS = [
  ['Roads', 'Road maintenance and street safety'],
  ['Electricity', 'Street lighting and electrical infrastructure'],
  ['Water Supply', 'Water mains, leaks and public taps'],
  ['Sanitation', 'Waste collection and public cleanliness'],
  ['Drainage', 'Stormwater drains and flood prevention']
];

export const DEFAULT_WARDS = [
  ['Central Ward', 12.9716, 77.5946],
  ['Lakeview Ward', 12.9752, 77.6018],
  ['Market Ward', 12.9678, 77.5869],
  ['Garden Ward', 12.9632, 77.5984],
  ['East Park Ward', 12.9804, 77.6122],
  ['Millers Ward', 12.9872, 77.5921],
  ['South Gate Ward', 12.9566, 77.5905],
  ['Tech Park Ward', 12.9688, 77.6165]
];

export const db = new Database(dbPath);
db.pragma('foreign_keys = ON');
if (dbPath !== ':memory:') {
  db.pragma('journal_mode = WAL');
}
db.exec(schema);

// Safe column migrations for existing databases
const issueColumns = new Set(db.pragma('table_info(issues)').map(c => c.name));
const issueAiColumns = [
  ['ai_summary', 'TEXT'],
  ['ai_severity', 'TEXT'],
  ['ai_priority', 'TEXT'],
  ['ai_recommended_action', 'TEXT'],
  ['ai_reasoning', 'TEXT'],
  ['ai_confidence', 'REAL'],
  ['ai_provider', 'TEXT'],
  ['ai_model', 'TEXT'],
  ['ai_status', "TEXT NOT NULL DEFAULT 'none'"]
];
for (const [col, definition] of issueAiColumns) {
  if (!issueColumns.has(col)) {
    db.exec(`ALTER TABLE issues ADD COLUMN ${col} ${definition}`);
  }
}

const pointColumns = db.pragma('table_info(point_ledger)');
if (!pointColumns.some(column => column.name === 'period')) {
  db.exec(`
    ALTER TABLE point_ledger RENAME TO point_ledger_legacy;
    CREATE TABLE point_ledger (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      issue_id INTEGER REFERENCES issues(id) ON DELETE SET NULL,
      action TEXT NOT NULL CHECK (action IN ('report','resolved','upvote','vote')),
      points INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      period TEXT NOT NULL DEFAULT '',
      UNIQUE (user_id, issue_id, action, period)
    );
    INSERT INTO point_ledger (id,user_id,issue_id,action,points,created_at,period)
      SELECT id,user_id,issue_id,action,points,created_at,'' FROM point_ledger_legacy;
    DROP TABLE point_ledger_legacy;
    CREATE INDEX IF NOT EXISTS idx_points_user_time ON point_ledger(user_id, created_at);
  `);
}

if (db.prepare('SELECT COUNT(*) AS n FROM departments').get().n === 0) {
  const insertDept = db.prepare('INSERT INTO departments (name, description) VALUES (?, ?)');
  DEFAULT_DEPARTMENTS.forEach(row => insertDept.run(...row));
}
if (db.prepare('SELECT COUNT(*) AS n FROM wards').get().n === 0) {
  const insertWard = db.prepare('INSERT INTO wards (name, latitude, longitude) VALUES (?, ?, ?)');
  DEFAULT_WARDS.forEach(row => insertWard.run(...row));
}
