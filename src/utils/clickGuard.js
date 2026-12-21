import { LIMITS } from '../config/constants.js';

/**
 * Tıklama kilidi: aynı anahtar `windowMs` içinde yalnız bir kez işlenir.
 * @param {{ windowMs?: number, now?: () => number }} options
 * @returns {{ tryAcquire: (key: string) => boolean }}
 */
export function createClickGuard({ windowMs = LIMITS.CLICK_LOCK_MS, now = Date.now } = {}) {
  /** @type {Map<string, number>} */
  const entries = new Map();

  function tryAcquire(key) {
    // Her çağrıda süresi geçmiş kayıtları temizle.
    for (const [existingKey, timestamp] of entries) {
      if (now() - timestamp >= windowMs) {
        entries.delete(existingKey);
      }
    }
    if (entries.has(key)) {
      return false;
    }
    entries.set(key, now());
    return true;
  }

  return { tryAcquire };
}
