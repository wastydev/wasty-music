import 'dotenv/config';
import { buildApp } from './app.js';
import { redact } from './utils/redact.js';

let app = null;
let shuttingDown = false;

async function shutdown(code) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  try {
    await app?.stop?.();
  } catch (err) {
    console.error(`[shutdown] Temizlik sırasında hata: ${redact(err)}`);
  }
  process.exit(code);
}

process.on('SIGINT', () => {
  void shutdown(0);
});

process.on('SIGTERM', () => {
  void shutdown(0);
});

process.on('unhandledRejection', (reason) => {
  console.error(`[unhandledRejection] ${redact(reason)}`);
});

process.on('uncaughtException', (err) => {
  console.error(`[uncaughtException] ${redact(err)}`);
  void shutdown(1);
});

try {
  app = await buildApp();
  await app.start();
} catch (err) {
  console.error(`[startup] Başlatma başarısız: ${redact(err)}`);
  await app?.stop?.().catch(() => {});
  process.exit(1);
}
