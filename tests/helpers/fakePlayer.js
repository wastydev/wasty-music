const PLAYER_METHODS = ['play', 'stop', 'pause', 'seek', 'setVolume', 'applyFilters', 'destroy'];

/**
 * PlayerHandle benzeri sahte player. Tüm metot çağrıları `calls` dizisine
 * `[metotAdı, ...argümanlar]` biçiminde kaydedilir.
 *
 * - `failNext(method, error)`: ilgili metodun bir sonraki çağrısı `error` ile reddeder.
 * - `override(method, impl)`: metodun davranışını tamamen değiştirir.
 * - `position` / `ping`: okunabilir ve yazılabilir özellikler.
 *
 * @param {{ position?: number, ping?: number | null }} [options]
 */
export function createFakePlayer({ position = 0, ping = 42 } = {}) {
  const calls = [];
  const failQueue = new Map();
  const overrides = new Map();
  let positionValue = position;
  let pingValue = ping;

  function run(method, args) {
    const queued = failQueue.get(method);
    let pendingError = null;
    if (queued && queued.length > 0) {
      pendingError = queued.shift();
      if (queued.length === 0) {
        failQueue.delete(method);
      }
    }
    calls.push([method, ...args]);
    if (pendingError) {
      return Promise.reject(pendingError);
    }
    const override = overrides.get(method);
    if (override) {
      return Promise.resolve(override(...args));
    }
    return Promise.resolve();
  }

  const player = {
    calls,
    failNext(method, error) {
      const queued = failQueue.get(method) ?? [];
      queued.push(error);
      failQueue.set(method, queued);
    },
    override(method, impl) {
      overrides.set(method, impl);
    },
  };

  for (const method of PLAYER_METHODS) {
    player[method] = (...args) => run(method, args);
  }

  Object.defineProperty(player, 'position', {
    get: () => positionValue,
    set: (value) => {
      positionValue = value;
    },
  });
  Object.defineProperty(player, 'ping', {
    get: () => pingValue,
    set: (value) => {
      pingValue = value;
    },
  });

  return player;
}
