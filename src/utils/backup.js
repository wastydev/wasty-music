import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const DEFAULT_KEEP = 7;

function pad(value, length) {
  return String(value).padStart(length, '0');
}

function buildBackupFileName(now) {
  const date = now instanceof Date ? now : new Date(now);
  const year = pad(date.getUTCFullYear(), 4);
  const month = pad(date.getUTCMonth() + 1, 2);
  const day = pad(date.getUTCDate(), 2);
  const hours = pad(date.getUTCHours(), 2);
  const minutes = pad(date.getUTCMinutes(), 2);
  const seconds = pad(date.getUTCSeconds(), 2);
  const millis = pad(date.getUTCMilliseconds(), 3);
  return `bot-${year}${month}${day}-${hours}${minutes}${seconds}-${millis}.db`;
}

function integrityOk(db) {
  const rows = db.prepare('PRAGMA integrity_check').all();
  return rows.length === 1 && rows[0]?.integrity_check === 'ok';
}

/**
 * Yedek dosyasını salt-okunur açar ve `PRAGMA integrity_check` sonucu `ok` ise true döner.
 * Dosya yoksa, açılamazsa veya bozuksa false döner.
 */
export function verifyBackupFile(file) {
  let db;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    return integrityOk(db);
  } catch {
    return false;
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Kapatma hatası doğrulama sonucunu değiştirmez.
      }
    }
  }
}

function normalizeKeep(keep) {
  const parsed = Number(keep);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_KEEP;
  }
  return Math.max(1, Math.trunc(parsed));
}

function pruneBackups(backupDir, keep, removeFile = rmSync) {
  const entries = readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.db'))
    .map((entry) => {
      const file = path.join(backupDir, entry.name);
      return { name: entry.name, file, mtimeMs: statSync(file).mtimeMs };
    });
  // En yeni önce; eşit mtime'da isim azalan (deterministik).
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  const removed = [];
  const failed = [];
  for (const entry of entries.slice(keep)) {
    try {
      removeFile(entry.file, { force: true });
      removed.push(entry.name);
    } catch {
      failed.push(entry.name);
    }
  }
  return { removed, failed };
}

/**
 * WAL-güvenli anlık görüntü alır (`VACUUM INTO`), dosyayı doğrular ve
 * `backupDir` içindeki en yeni `keep` adet `.db` dosyasını korur.
 */
export function createBackup({
  db,
  backupDir,
  now = new Date(),
  keep = DEFAULT_KEEP,
  verify = verifyBackupFile,
  removeFile = rmSync,
} = {}) {
  if (!db) {
    throw new Error('createBackup: db zorunlu');
  }
  if (typeof backupDir !== 'string' || backupDir.trim() === '') {
    throw new Error('createBackup: backupDir zorunlu');
  }

  const dir = path.resolve(backupDir);
  mkdirSync(dir, { recursive: true });
  const fileName = buildBackupFileName(now);
  const file = path.join(dir, fileName);
  const escapedPath = file.replaceAll("'", "''");
  db.exec(`VACUUM INTO '${escapedPath}'`);

  let verified;
  try {
    verified = Boolean(verify(file));
  } catch {
    verified = false;
  }
  if (!verified) {
    try {
      rmSync(file, { force: true });
    } catch {
      // Silme hatası asıl doğrulama hatasını gizlemesin.
    }
    throw new Error(`Yedek dosyası doğrulanamadı: ${fileName}`);
  }

  const { removed, failed } = pruneBackups(dir, normalizeKeep(keep), removeFile);
  return { file, removed, failed };
}
