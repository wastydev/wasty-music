import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    const databasePath = path.resolve(dbPath);
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const databasePath = dbPath === ':memory:' ? ':memory:' : path.resolve(dbPath);
  const db = new Database(databasePath);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  if (dbPath !== ':memory:') {
    const mode = db.pragma('journal_mode = WAL', { simple: true });
    if (String(mode).toLowerCase() !== 'wal') {
      try {
        db.close();
      } catch {
        // Kapatma hatası asıl WAL doğrulama hatasını gölgelemesin.
      }
      throw new Error(`Veritabanı WAL moduna alınamadı: ${String(mode)} (${databasePath})`);
    }
  }
  return db;
}

export function closeDatabase(db) {
  db.close();
}
