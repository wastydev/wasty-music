import { Shoukaku, Connectors, Constants, LoadType } from 'shoukaku';
import { LavalinkUnavailableError, UserError } from '../core/errors.js';
import { text } from '../ui/text.js';
import { volumeGain } from '../services/voiceService.js';

const EVENTS = new Set(['end', 'exception', 'stuck', 'closed']);

const MANAGER_OPTIONS = Object.freeze({
  resume: true,
  resumeTimeout: 60,
  reconnectTries: 60,
  reconnectInterval: 5,
  restTimeout: 10_000,
  moveOnDisconnect: false,
});

const RECONNECT_WATCHDOG_MS = 10_000;

/**
 * Kopmuş (DISCONNECTED) Lavalink node'larına yeniden bağlanmayı dener.
 * Shoukaku'nun ilk bağlantı denemeleri tükendiğinde (ör. bot Lavalink'ten önce
 * başladıysa) node bir daha kendiliğinden bağlanmaz; bu yardımcı periyodik
 * olarak `connect()` çağırır.
 * @param {object} manager
 * @param {object} logger
 * @returns {number} yeniden bağlanma denenmiş node sayısı
 */
export function reconnectDisconnectedNodes(manager, logger) {
  let attempted = 0;
  const nodes = manager?.nodes;
  if (!nodes || typeof nodes.values !== 'function') {
    return attempted;
  }
  for (const node of nodes.values()) {
    if (node?.state !== Constants.State.DISCONNECTED) {
      continue;
    }
    if (typeof node.connect !== 'function') {
      continue;
    }
    attempted += 1;
    logger.warn({ node: node.name }, 'Lavalink node bağlantısı koptu, yeniden bağlanılıyor');
    try {
      Promise.resolve(node.connect()).catch((err) => {
        logger.warn({ err, node: node.name }, 'Lavalink node yeniden bağlanamadı');
      });
    } catch (err) {
      logger.warn({ err, node: node.name }, 'Lavalink node yeniden bağlanamadı');
    }
  }
  return attempted;
}

/**
 * Gerçek Shoukaku yöneticisini oluşturur.
 * @param {{ client: object, nodes: object[], options: object }} args
 * @returns {Shoukaku}
 */
export function defaultCreateManager({ client, nodes, options }) {
  return new Shoukaku(new Connectors.DiscordJS(client), nodes, options);
}

function resolveThumbnail(info) {
  const direct = info?.artworkUrl ?? info?.thumbnail ?? null;
  if (typeof direct === 'string' && /^https?:\/\//i.test(direct)) {
    return direct;
  }
  // Lavalink v4 bazı kaynaklarda artworkUrl döndürmez; YouTube için video ID'den türet.
  const id = info?.identifier;
  const source = String(info?.sourceName ?? '');
  if (
    typeof id === 'string' &&
    /^[A-Za-z0-9_-]{11}$/.test(id) &&
    source.toLowerCase() === 'youtube'
  ) {
    return `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  }
  return null;
}

function toQueueTrack(track) {
  const info = track?.info ?? {};
  return {
    encoded: track?.encoded,
    title: info.title,
    author: info.author,
    uri: info.uri ?? '',
    duration: info.length,
    isStream: Boolean(info.isStream),
    isSeekable: Boolean(info.isSeekable),
    source: info.sourceName,
    thumbnail: resolveThumbnail(info),
  };
}

function toApiFilters(filters) {
  if (!filters || typeof filters !== 'object') {
    return {};
  }
  return structuredClone(filters);
}

/**
 * Shoukaku player için ince handle.
 *
 * Lavalink `player.position`'ı yaklaşık 5 saniyede bir (playerUpdate) günceller.
 * Kart ilerlemesinin akıcı görünmesi için handle içinde son ham pozisyon ve o
 * değerin zaman damgası (anchor) tutulur; `position` getter'ı okumalar arasında
 * `sonPozisyon + (şimdi - sonZaman)` ile interpol edilir. Ham pozisyon değişince
 * anchor yeniden ayarlanır; paused iken pozisyon donuk kalır.
 *
 * @param {object} player Shoukaku Player örneği (veya uyumlu sahte)
 * @param {{ onCleanup?: () => void, now?: () => number }} [options]
 * @returns {object}
 */
export function createPlayerHandle(player, { onCleanup, now = Date.now } = {}) {
  let cleaned = false;
  let paused = false;
  const initialRaw = player?.position;
  // Son görülen ham pozisyon; yalnızca ham değer DEĞİŞTİĞinde anchor güncellenir.
  let sonHam = Number.isFinite(initialRaw) ? initialRaw : null;
  let sonPozisyon = sonHam ?? 0;
  let sonZaman = now();
  const cleanup = () => {
    if (cleaned) {
      return;
    }
    cleaned = true;
    onCleanup?.();
  };

  const currentPosition = (t) => {
    if (paused) {
      return sonPozisyon;
    }
    return sonPozisyon + (t - sonZaman);
  };

  return {
    get position() {
      const t = now();
      const raw = player.position;
      if (!Number.isFinite(raw)) {
        return 0;
      }
      if (raw !== sonHam) {
        // Ham pozisyon değişti (Lavalink playerUpdate): anchor'ı tazele.
        sonHam = raw;
        sonPozisyon = raw;
        sonZaman = t;
      }
      return currentPosition(t);
    },
    get ping() {
      return player.ping ?? null;
    },
    async play(
      track,
      { volumePercent = 80, filters = {}, position = 0, paused: startPaused = false } = {},
    ) {
      // Yeni parça: anchor verilen pozisyona (varsayılan 0) sıfırlanır.
      const t = now();
      sonPozisyon = Number.isFinite(position) ? position : 0;
      sonZaman = t;
      paused = Boolean(startPaused);
      await player.update({
        track: { encoded: track.encoded },
        position,
        volume: volumeGain(volumePercent),
        filters: toApiFilters(filters),
        paused: Boolean(startPaused),
      });
    },
    stop() {
      return player.stopTrack();
    },
    pause(nextPaused) {
      // Freeze/devam: anchor güncel görünen pozisyona ve şimdiki zamana alınır.
      const t = now();
      const next = Boolean(nextPaused);
      sonPozisyon = currentPosition(t);
      sonZaman = t;
      paused = next;
      return player.setPaused(next);
    },
    seek(positionMs) {
      // Seek: anchor doğrudan hedef pozisyona alınır.
      sonPozisyon = positionMs;
      sonZaman = now();
      return player.seekTo(positionMs);
    },
    setVolume(percent) {
      return player.setGlobalVolume(volumeGain(percent));
    },
    applyFilters(filters, _volumePercent) {
      const empty = !filters || typeof filters !== 'object' || Object.keys(filters).length === 0;
      if (empty) {
        return player.clearFilters();
      }
      return player.setFilters(filters);
    },
    async destroy() {
      cleanup();
      await player.destroy();
    },
  };
}

/**
 * Lavalink/Shoukaku adaptörü oluşturur.
 * @param {{
 *   client: object,
 *   config: { lavalink: { host: string, port: number|string, password: string, nodeName: string } },
 *   logger: object,
 *   createManager?: (args: { client: object, nodes: object[], options: object }) => object,
 *   loadTypes?: object,
 * }} deps
 * @returns {object}
 */
export function createLavalinkAdapter({
  client,
  config,
  logger,
  createManager = defaultCreateManager,
  loadTypes = LoadType,
} = {}) {
  const nodes = [
    {
      name: config.lavalink.nodeName,
      url: `${config.lavalink.host}:${config.lavalink.port}`,
      auth: config.lavalink.password,
    },
  ];
  const options = { ...MANAGER_OPTIONS };
  const manager = createManager({ client, nodes, options });

  manager.on('error', (name, err) => logger.error({ err, node: name }, 'Lavalink node error'));
  manager.on('close', (name, code, reason) =>
    logger.warn({ node: name, code, reason }, 'Lavalink node closed'),
  );
  manager.on('reconnecting', (name, tries, interval) =>
    logger.warn({ node: name, tries, interval }, 'Lavalink node reconnecting'),
  );

  // Shoukaku ilk bağlantı denemeleri tükendiğinde node'yu DISCONNECTED bırakır
  // (ör. bot Lavalink hazır olmadan başladı). Periyodik kontrol kalıcı kopmayı önler.
  const reconnectWatchdog = setInterval(() => {
    reconnectDisconnectedNodes(manager, logger);
  }, RECONNECT_WATCHDOG_MS);
  if (typeof reconnectWatchdog.unref === 'function') {
    reconnectWatchdog.unref();
  }

  /** @type {Map<string, Set<Function>>} */
  const handlers = new Map([...EVENTS].map((event) => [event, new Set()]));
  /** @type {Map<string, { handle: object, player: object, cleanup: () => void }>} */
  const players = new Map();

  function emit(event, payload) {
    const listeners = handlers.get(event);
    if (!listeners) {
      return;
    }
    for (const listener of [...listeners]) {
      try {
        listener(payload);
      } catch (err) {
        logger.error({ err, event }, 'Lavalink olay dinleyicisi hata verdi');
      }
    }
  }

  function on(event, handler) {
    if (!EVENTS.has(event)) {
      throw new RangeError(`Bilinmeyen Lavalink olayı: ${String(event)}`);
    }
    if (typeof handler !== 'function') {
      throw new TypeError('Lavalink olay dinleyicisi fonksiyon olmalı');
    }
    const listeners = handlers.get(event);
    listeners.add(handler);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      listeners.delete(handler);
    };
  }

  async function resolve(query) {
    const node = manager.getIdealNode?.();
    if (!node) {
      throw new LavalinkUnavailableError(text.errors.lavalinkUnavailable);
    }
    let response;
    try {
      response = await node.rest.resolve(query);
    } catch (err) {
      logger.warn(
        { node: node.name, error: err?.message ?? String(err) },
        'Lavalink resolve isteği başarısız',
      );
      throw new LavalinkUnavailableError(text.errors.lavalinkUnavailable);
    }
    if (!response) {
      throw new LavalinkUnavailableError(text.errors.lavalinkUnavailable);
    }

    switch (response.loadType) {
      case loadTypes.TRACK:
        return { type: 'track', tracks: [toQueueTrack(response.data)], playlistName: null };
      case loadTypes.PLAYLIST: {
        const playlistTracks = Array.isArray(response.data?.tracks)
          ? response.data.tracks.map(toQueueTrack)
          : [];
        return {
          type: 'playlist',
          tracks: playlistTracks,
          playlistName: response.data?.info?.name ?? null,
        };
      }
      case loadTypes.SEARCH: {
        const searchTracks = Array.isArray(response.data) ? response.data.map(toQueueTrack) : [];
        return { type: 'search', tracks: searchTracks, playlistName: null };
      }
      case loadTypes.EMPTY:
        throw new UserError(text.errors.noResults);
      case loadTypes.ERROR:
        throw new UserError(`${text.errors.loadFailed}: ${text.errors.noResults}`);
      default:
        throw new UserError(text.errors.noResults);
    }
  }

  async function join(guildId, shardId, channelId) {
    const existing = players.get(guildId);
    if (existing) {
      return existing.handle;
    }

    const player = await manager.joinVoiceChannel({
      guildId,
      shardId,
      channelId,
      deaf: true,
      mute: false,
    });

    const playerListeners = {};
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      for (const [event, listener] of Object.entries(playerListeners)) {
        player.off?.(event, listener);
      }
    };

    const handle = createPlayerHandle(player, { onCleanup: cleanup });

    playerListeners.end = (event) => {
      emit('end', {
        guildId,
        reason: event?.reason ?? null,
        trackId: event?.track?.encoded ?? null,
      });
    };
    playerListeners.exception = (event) => {
      emit('exception', {
        guildId,
        error: event?.exception ?? event,
        trackId: event?.track?.encoded ?? null,
      });
    };
    playerListeners.stuck = (event) => {
      emit('stuck', { guildId, trackId: event?.track?.encoded ?? null });
    };
    playerListeners.closed = (event) => {
      const entry = players.get(guildId);
      if (entry && entry.handle === handle) {
        players.delete(guildId);
        entry.cleanup();
      }
      emit('closed', { guildId, code: event?.code ?? null, reason: event?.reason ?? null });
    };

    for (const [event, listener] of Object.entries(playerListeners)) {
      player.on(event, listener);
    }
    players.set(guildId, { handle, player, cleanup });

    return handle;
  }

  async function leave(guildId) {
    try {
      await manager.leaveVoiceChannel(guildId);
    } finally {
      const entry = players.get(guildId);
      if (entry) {
        entry.cleanup();
        players.delete(guildId);
      }
    }
  }

  function getPlayer(guildId) {
    return players.get(guildId)?.handle ?? null;
  }

  function getStatus() {
    const nodeList = [...(manager.nodes?.values?.() ?? [])].map((node) => ({
      name: node.name,
      connected: node.state === Constants.State.CONNECTED,
      state: node.state,
    }));
    return { ready: nodeList.some((node) => node.connected), nodes: nodeList };
  }

  async function close() {
    clearInterval(reconnectWatchdog);
    for (const [guildId, entry] of [...players.entries()]) {
      players.delete(guildId);
      entry.cleanup();
      try {
        await entry.handle.destroy();
      } catch (err) {
        logger.warn({ err, guildId }, 'Lavalink player kapatılamadı');
      }
    }
    for (const node of [...(manager.nodes?.values?.() ?? [])]) {
      try {
        node.disconnect(1000, 'shutdown');
      } catch (err) {
        logger.warn({ err, node: node.name }, 'Lavalink node bağlantısı kesilemedi');
      }
    }
  }

  return {
    resolve,
    join,
    leave,
    getPlayer,
    getStatus,
    on,
    close,
  };
}
