import type { SqliteDatabase } from './sqlite.js';

export const SCHEMA_VERSION = 3;

/**
 * Full DramaMesh SQLite schema. Every table uses TEXT nanoid primary keys and
 * ISO-8601 timestamps. `ON DELETE CASCADE` keeps the project bundle coherent
 * when a project / episode / shot is deleted.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  logline TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '短剧',
  visual_style TEXT NOT NULL DEFAULT 'cyberpunk-neon-noir',
  aspect_ratio TEXT NOT NULL DEFAULT '9:16',
  outline TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS episodes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  episode_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  synopsis TEXT NOT NULL DEFAULT '',
  order_index INTEGER NOT NULL DEFAULT 0,
  bgm_volume REAL NOT NULL DEFAULT 0.8,
  bgm_url TEXT,
  bgm_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_episodes_project ON episodes(project_id, order_index);

CREATE TABLE IF NOT EXISTS scenes (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL DEFAULT 0,
  heading TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  time_of_day TEXT NOT NULL DEFAULT '夜',
  action TEXT NOT NULL DEFAULT '',
  dialogue_lines TEXT NOT NULL DEFAULT '[]',
  hook_tag TEXT,
  staging TEXT,
  notes TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scenes_episode ON scenes(episode_id, order_index);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  appearance_prompt TEXT NOT NULL DEFAULT '',
  consistency_seed TEXT NOT NULL DEFAULT '',
  voice_profile TEXT NOT NULL DEFAULT '',
  reference_image_url TEXT NOT NULL DEFAULT '',
  lock_phrase TEXT NOT NULL DEFAULT '',
  reference_views TEXT NOT NULL DEFAULT '[]',
  lighting_variants TEXT NOT NULL DEFAULT '[]',
  wardrobes TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id, type);

CREATE TABLE IF NOT EXISTS shots (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  scene_id TEXT REFERENCES scenes(id) ON DELETE SET NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  shot_size TEXT NOT NULL DEFAULT 'MS',
  camera_move TEXT NOT NULL DEFAULT 'static',
  duration_sec REAL NOT NULL DEFAULT 4,
  transition TEXT NOT NULL DEFAULT 'cut',
  visual_prompt TEXT NOT NULL DEFAULT '',
  negative_prompt TEXT NOT NULL DEFAULT '',
  dialogue TEXT NOT NULL DEFAULT '',
  speaker_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
  emotion TEXT NOT NULL DEFAULT '',
  wardrobe_id TEXT,
  motion_prompt TEXT NOT NULL DEFAULT '',
  group_id TEXT,
  trim_start_sec REAL,
  trim_end_sec REAL,
  canvas_x REAL,
  canvas_y REAL,
  bound_asset_ids TEXT NOT NULL DEFAULT '[]',
  media_history TEXT NOT NULL DEFAULT '[]',
  start_frame_url TEXT,
  end_frame_url TEXT,
  video_url TEXT,
  audio_url TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  assignee_name TEXT,
  assignee_role TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shots_episode ON shots(episode_id, order_index);
CREATE INDEX IF NOT EXISTS idx_shots_scene ON shots(scene_id);

CREATE TABLE IF NOT EXISTS pins (
  id TEXT PRIMARY KEY,
  shot_id TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
  frame_target TEXT NOT NULL DEFAULT 'start',
  x_percent REAL NOT NULL,
  y_percent REAL NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  author_role TEXT NOT NULL DEFAULT 'director',
  author_color TEXT NOT NULL DEFAULT '#F97316',
  content TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pins_shot ON pins(shot_id);

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  actor_name TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT 'director',
  actor_color TEXT NOT NULL DEFAULT '#F97316',
  action_type TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  entity_type TEXT,
  entity_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activities_project ON activities(project_id, created_at);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  actor_name TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT 'director',
  actor_color TEXT NOT NULL DEFAULT '#F97316',
  content TEXT NOT NULL,
  shot_ref_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_project ON chat_messages(project_id, created_at);

CREATE TABLE IF NOT EXISTS outline_chat_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  engine TEXT,
  phase TEXT NOT NULL DEFAULT 'outline',
  changes_summary TEXT,
  previous_outline TEXT,
  suggested_questions TEXT,
  action_card TEXT,
  action_card_submission TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outline_chat_project ON outline_chat_messages(project_id, created_at);

CREATE TABLE IF NOT EXISTS stage_chat_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  episode_id TEXT,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  engine TEXT,
  changes_summary TEXT,
  previous_snapshot TEXT,
  suggested_questions TEXT,
  action_card TEXT,
  action_card_submission TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stage_chat_scope ON stage_chat_messages(project_id, stage, episode_id, created_at);

CREATE TABLE IF NOT EXISTS render_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  episode_id TEXT NOT NULL DEFAULT '',
  shot_id TEXT,
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  progress REAL NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT '',
  total_items INTEGER,
  completed_items INTEGER,
  output_url TEXT,
  error TEXT,
  failed_item_ids TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_render_jobs_project ON render_jobs(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_render_jobs_episode ON render_jobs(episode_id, created_at);
`;

function tableColumns(db: SqliteDatabase, table: string): Set<string> {
  const rows = db.all<{ name: unknown }>(`PRAGMA table_info(${table})`);
  return new Set(rows.map((row) => String(row.name)));
}

function addColumnIfMissing(db: SqliteDatabase, table: string, column: string, definition: string): void {
  const columns = tableColumns(db, table);
  if (columns.size === 0) return;
  if (columns.has(column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/**
 * Upgrade legacy render_jobs tables that still carry a hard foreign key on
 * episode_id. Project-level batch jobs (batch_assets) may have no episode, so
 * the old constraint would abort inserts. The migration rebuilds the table
 * once, preserving existing rows and indexes.
 */
function migrateRenderJobsLegacyFk(db: SqliteDatabase): void {
  const fks = db.all<Record<string, unknown>>('PRAGMA foreign_key_list(render_jobs)');
  const hasLegacyEpisodeFk = fks.some((fk) => String(fk.from) === 'episode_id');
  if (!hasLegacyEpisodeFk) return;
  db.transaction(() => {
    db.exec('ALTER TABLE render_jobs RENAME TO render_jobs_legacy');
    db.exec(`
      CREATE TABLE render_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        episode_id TEXT NOT NULL DEFAULT '',
        shot_id TEXT,
        type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        progress REAL NOT NULL DEFAULT 0,
        stage TEXT NOT NULL DEFAULT '',
        total_items INTEGER,
        completed_items INTEGER,
        output_url TEXT,
        error TEXT,
        failed_item_ids TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const legacyCols = tableColumns(db, 'render_jobs_legacy');
    const pick = (name: string, fallback: string) => (legacyCols.has(name) ? name : fallback);
    db.exec(`
      INSERT INTO render_jobs (id, project_id, episode_id, shot_id, type, status, progress, stage, total_items, completed_items, output_url, error, failed_item_ids, created_at, updated_at)
      SELECT id, project_id, ${pick('episode_id', "''")}, ${pick('shot_id', 'NULL')}, type, status, progress, stage,
             ${pick('total_items', 'NULL')}, ${pick('completed_items', 'NULL')}, output_url, error, ${pick('failed_item_ids', 'NULL')}, created_at, updated_at
      FROM render_jobs_legacy;
    `);
    db.exec('DROP TABLE render_jobs_legacy');
    db.exec('CREATE INDEX IF NOT EXISTS idx_render_jobs_project ON render_jobs(project_id, created_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_render_jobs_episode ON render_jobs(episode_id, created_at)');
  });
}

export function migrate(db: SqliteDatabase): void {
  db.exec(SCHEMA_SQL);
  addColumnIfMissing(db, 'episodes', 'bgm_url', 'TEXT');
  addColumnIfMissing(db, 'episodes', 'bgm_name', 'TEXT');
  addColumnIfMissing(db, 'projects', 'outline', 'TEXT');
  addColumnIfMissing(db, 'scenes', 'staging', 'TEXT');
  addColumnIfMissing(db, 'assets', 'lock_phrase', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, 'assets', 'reference_views', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing(db, 'assets', 'lighting_variants', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing(db, 'shots', 'wardrobe_id', 'TEXT');
  addColumnIfMissing(db, 'shots', 'media_history', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing(db, 'shots', 'motion_prompt', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, 'shots', 'group_id', 'TEXT');
  addColumnIfMissing(db, 'shots', 'trim_start_sec', 'REAL');
  addColumnIfMissing(db, 'shots', 'trim_end_sec', 'REAL');
  addColumnIfMissing(db, 'shots', 'canvas_x', 'REAL');
  addColumnIfMissing(db, 'shots', 'canvas_y', 'REAL');
  migrateRenderJobsLegacyFk(db);
  addColumnIfMissing(db, 'render_jobs', 'shot_id', 'TEXT');
  addColumnIfMissing(db, 'render_jobs', 'total_items', 'INTEGER');
  addColumnIfMissing(db, 'render_jobs', 'completed_items', 'INTEGER');
  addColumnIfMissing(db, 'render_jobs', 'failed_item_ids', 'TEXT');
  addColumnIfMissing(db, 'outline_chat_messages', 'action_card', 'TEXT');
  addColumnIfMissing(db, 'outline_chat_messages', 'action_card_submission', 'TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_render_jobs_episode ON render_jobs(episode_id, created_at)');
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
}
