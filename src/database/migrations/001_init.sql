CREATE TABLE guild_settings (
  guild_id TEXT PRIMARY KEY,
  dj_role_id TEXT,
  stay_247 INTEGER NOT NULL DEFAULT 0 CHECK (stay_247 IN (0, 1)),
  stay_channel_id TEXT,
  default_volume INTEGER NOT NULL DEFAULT 80 CHECK (default_volume BETWEEN 0 AND 150),
  max_bitrate INTEGER NOT NULL DEFAULT 1 CHECK (max_bitrate IN (0, 1)),
  updated_at INTEGER NOT NULL
);

CREATE TABLE playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  guild_id TEXT,
  name TEXT NOT NULL COLLATE NOCASE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, guild_id, name)
);

CREATE TABLE playlist_tracks (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  title TEXT,
  author TEXT,
  uri TEXT,
  duration INTEGER,
  PRIMARY KEY (playlist_id, position)
);
