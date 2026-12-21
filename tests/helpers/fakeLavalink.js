import { createFakePlayer } from './fakePlayer.js';

const EVENTS = ['end', 'exception', 'stuck', 'closed'];

/**
 * Lavalink adaptörü benzeri sahte bağlantı.
 *
 * - `resolve`: çağrıyı `resolveCalls`'a kaydeder; `resolveError` varsa fırlatır.
 *   `resolveResult` dizi ise sıradan tüketir, fonksiyon ise `(query)` sonucunu bekler.
 * - `join`: çağrıyı `{ guildId, shardId, channelId }` olarak kaydeder; `joinError`
 *   varsa fırlatır; `player ?? createPlayer?.(guildId) ?? createFakePlayer()` döner
 *   ve `players` haritasına yazar.
 * - `on`: abonelik kaydeder, unsubscribe fonksiyonu döndürür.
 * - `emit(event, payload)`: kayıtlı handler'ları çağırır ve `emitted`'a yazar.
 *
 * @param {{
 *   resolveResult?: unknown,
 *   resolveError?: unknown,
 *   joinError?: unknown,
 *   player?: object,
 *   createPlayer?: (guildId: string) => object | undefined,
 * }} [options]
 */
export function createFakeLavalink({
  resolveResult,
  resolveError,
  joinError,
  player,
  createPlayer,
} = {}) {
  const emitted = [];
  const handlers = new Map(EVENTS.map((event) => [event, new Set()]));
  const resolveCalls = [];
  const joinCalls = [];
  const leaveCalls = [];
  /** @type {Map<string, object>} */
  const players = new Map();
  const resolveQueue = Array.isArray(resolveResult) ? [...resolveResult] : null;

  const adapter = {
    async resolve(query) {
      resolveCalls.push(query);
      if (resolveError) {
        throw resolveError;
      }
      if (resolveQueue) {
        return resolveQueue.length > 0
          ? resolveQueue.shift()
          : { type: 'search', tracks: [], playlistName: null };
      }
      if (typeof resolveResult === 'function') {
        return resolveResult(query);
      }
      return resolveResult ?? { type: 'search', tracks: [], playlistName: null };
    },
    async join(guildId, shardId, channelId) {
      joinCalls.push({ guildId, shardId, channelId });
      if (joinError) {
        throw joinError;
      }
      const created = player ?? createPlayer?.(guildId) ?? createFakePlayer();
      players.set(guildId, created);
      return created;
    },
    async leave(guildId) {
      leaveCalls.push(guildId);
    },
    getPlayer(guildId) {
      return players.get(guildId) ?? null;
    },
    getStatus() {
      return { ready: true, nodes: [] };
    },
    on(event, handler) {
      const listeners = handlers.get(event);
      if (!listeners) {
        throw new RangeError(`Bilinmeyen Lavalink olayı: ${String(event)}`);
      }
      listeners.add(handler);
      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        listeners.delete(handler);
      };
    },
  };

  function emit(event, payload) {
    emitted.push({ event, payload });
    const listeners = handlers.get(event);
    if (!listeners) {
      return;
    }
    for (const listener of [...listeners]) {
      listener(payload);
    }
  }

  return { adapter, emitted, resolveCalls, joinCalls, leaveCalls, players, emit };
}
