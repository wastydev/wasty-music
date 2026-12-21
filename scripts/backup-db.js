import 'dotenv/config';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { closeDatabase, openDatabase } from '../src/database/db.js';
import { createBackup } from '../src/utils/backup.js';

export async function main() {
  const dbPath = process.env.DB_PATH?.trim() || 'data/bot.db';
  const backupDir = process.env.BACKUP_DIR?.trim() || 'backups';

  if (!existsSync(dbPath)) {
    console.error(`Veritabanı dosyası bulunamadı: ${dbPath}`);
    process.exitCode = 1;
    return null;
  }

  const db = openDatabase(dbPath);
  try {
    const { file, removed, failed } = createBackup({ db, backupDir });
    console.log(`Yedek oluşturuldu: ${file}`);
    console.log(`Temizlenen eski yedek sayısı: ${removed.length}`);
    if (failed.length > 0) {
      console.warn(`Temizlenemeyen eski yedek sayısı: ${failed.length}`);
    }
    return { file, removed, failed };
  } finally {
    closeDatabase(db);
  }
}

const isCli = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  try {
    await main();
  } catch (err) {
    console.error(`Yedekleme başarısız: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
