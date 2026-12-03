-- IT Study Blog Initial Schema (Cloudflare D1 / SQLite)

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  id TEXT PRIMARY KEY,
  ip_hash TEXT NOT NULL,
  username TEXT NOT NULL,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(ip_hash, username)
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  pdf_r2_key TEXT,
  original_filename TEXT,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  thumbnail_asset_id TEXT,
  total_pages INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_posts_status_published ON posts(status, published_at DESC);

CREATE TABLE IF NOT EXISTS post_pages (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  page_number INTEGER NOT NULL CHECK (page_number >= 1),
  markdown_content TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(post_id, page_number),
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_post_pages_post_page ON post_pages(post_id, page_number);

CREATE TABLE IF NOT EXISTS post_assets (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('thumbnail', 'image')),
  r2_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_post_assets_post_id ON post_assets(post_id);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS post_tags (
  post_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  PRIMARY KEY (post_id, tag_id),
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
  FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Default Site Settings
INSERT OR IGNORE INTO site_settings (key, value) VALUES
  ('site_title', 'CYBER.DOCS // IT学習アーカイブ'),
  ('site_subtitle', 'PDFスライドとページ別Markdown解説で学ぶ技術ナレッジベース'),
  ('author_name', 'Admin Engineer'),
  ('author_bio', 'Cloudflare / Web / インフラ / システム設計の学習ログを記録しています。'),
  ('github_url', ''),
  ('x_url', ''),
  ('default_layout', 'split');

-- Japanese-friendly Full-Text Search (FTS5 trigram)
CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(
  post_id UNINDEXED,
  title,
  description,
  tokenize='trigram'
);

CREATE VIRTUAL TABLE IF NOT EXISTS post_pages_fts USING fts5(
  page_id UNINDEXED,
  post_id UNINDEXED,
  markdown_content,
  tokenize='trigram'
);

-- Sync triggers for posts_fts
CREATE TRIGGER IF NOT EXISTS trg_posts_ai AFTER INSERT ON posts BEGIN
  INSERT INTO posts_fts(post_id, title, description) VALUES (new.id, new.title, new.description);
END;

CREATE TRIGGER IF NOT EXISTS trg_posts_au AFTER UPDATE OF title, description ON posts BEGIN
  DELETE FROM posts_fts WHERE post_id = old.id;
  INSERT INTO posts_fts(post_id, title, description) VALUES (new.id, new.title, new.description);
END;

CREATE TRIGGER IF NOT EXISTS trg_posts_ad AFTER DELETE ON posts BEGIN
  DELETE FROM posts_fts WHERE post_id = old.id;
END;

-- Sync triggers for post_pages_fts
CREATE TRIGGER IF NOT EXISTS trg_post_pages_ai AFTER INSERT ON post_pages BEGIN
  INSERT INTO post_pages_fts(page_id, post_id, markdown_content) VALUES (new.id, new.post_id, new.markdown_content);
END;

CREATE TRIGGER IF NOT EXISTS trg_post_pages_au AFTER UPDATE OF markdown_content ON post_pages BEGIN
  DELETE FROM post_pages_fts WHERE page_id = old.id;
  INSERT INTO post_pages_fts(page_id, post_id, markdown_content) VALUES (new.id, new.post_id, new.markdown_content);
END;

CREATE TRIGGER IF NOT EXISTS trg_post_pages_ad AFTER DELETE ON post_pages BEGIN
  DELETE FROM post_pages_fts WHERE page_id = old.id;
END;
