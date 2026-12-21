import { fileURLToPath } from 'node:url';
import { loadConfig } from './config/config.js';
import { createDiscordClient } from './core/client.js';
import { createLogger } from './core/logger.js';
import { openDatabase, closeDatabase } from './database/db.js';
import { migrate } from './database/migrate.js';
import { loadCommands } from './handlers/commandHandler.js';
import { loadComponents } from './handlers/componentHandler.js';
import { loadEvents, registerEvents } from './handlers/eventHandler.js';
import { createInteractionHandler } from './handlers/interactionRouter.js';
import { createLavalinkAdapter } from './integrations/lavalink.js';
import { createNowplayingUi } from './integrations/nowplayingUi.js';
import { createMusicService } from './services/musicService.js';
import { createPlaylistService } from './services/playlistService.js';
import { createSettingsService } from './services/settingsService.js';
import * as voiceService from './services/voiceService.js';
import { text } from './ui/text.js';
import { createClickGuard } from './utils/clickGuard.js';

const COMMANDS_DIR = fileURLToPath(new URL('./commands', import.meta.url));
const COMPONENTS_DIR = fileURLToPath(new URL('./components', import.meta.url));
const EVENTS_DIR = fileURLToPath(new URL('./events', import.meta.url));

function resolveOverride(overrides, key, fallback) {
  return overrides[key] !== undefined ? overrides[key] : fallback();
}

export async function buildApp({ env = process.env, overrides = {} } = {}) {
  const o = overrides ?? {};
  const config = resolveOverride(o, 'config', () => loadConfig(env));
  const logger = resolveOverride(o, 'logger', () =>
    createLogger({ level: config.logLevel ?? 'info' }),
  );
  let db = null;
  let client = null;
  let lavalink = null;
  let music = null;
  let settings;
  let playlists;
  let voice;
  let nowplaying;
  let commands;
  let components;
  let events;
  try {
    db = resolveOverride(o, 'db', () => openDatabase(config.dbPath));
    migrate(db);
    client = resolveOverride(o, 'client', () => createDiscordClient());
    settings = createSettingsService(db);
    playlists = createPlaylistService(db);
    voice = resolveOverride(o, 'voice', () => voiceService);
    lavalink = resolveOverride(o, 'lavalink', () =>
      createLavalinkAdapter({ client, config, logger }),
    );
    nowplaying = resolveOverride(o, 'nowplaying', () =>
      createNowplayingUi({ client, logger, text }),
    );
    music = resolveOverride(o, 'music', () =>
      createMusicService({ lavalink, settings, voice, text, logger, nowplaying, playlists }),
    );
    commands = await resolveOverride(o, 'commands', () => loadCommands(COMMANDS_DIR));
    components = await resolveOverride(o, 'components', () => loadComponents(COMPONENTS_DIR));
    events = await resolveOverride(o, 'events', () => loadEvents(EVENTS_DIR));
  } catch (err) {
    // Kısmi kurulumda açılmış kaynakları sessizce ve idempotent biçimde kapat;
    // asıl hatayı çağırana aynen ilet.
    try {
      await music?.destroy?.();
    } catch {
      // yutulur
    }
    try {
      nowplaying?.destroy?.();
    } catch {
      // yutulur
    }
    try {
      await lavalink?.close?.();
    } catch {
      // yutulur
    }
    try {
      if (db) {
        closeDatabase(db);
      }
    } catch {
      // yutulur
    }
    try {
      client?.destroy?.();
    } catch {
      // yutulur
    }
    throw err;
  }
  const clickGuard = createClickGuard();

  const ctx = {
    config,
    logger,
    text,
    db,
    client,
    settings,
    playlists,
    lavalink,
    voice,
    nowplaying,
    music,
    commands,
    components,
    events,
    clickGuard,
    startedAt: Date.now(),
  };
  ctx.handleInteraction = createInteractionHandler({ commands, components, ctx, logger });
  registerEvents(client, events, ctx, logger);

  let stopped = false;
  let startPromise = null;

  function start() {
    if (startPromise) {
      return startPromise;
    }
    startPromise = (async () => {
      try {
        await client.login(config.discordToken);
      } catch (err) {
        startPromise = null;
        throw err;
      }
    })();
    return startPromise;
  }

  async function stop() {
    if (stopped) {
      return;
    }
    stopped = true;
    const steps = [
      ['music', () => music?.destroy?.()],
      ['nowplaying', () => nowplaying?.destroy?.()],
      ['lavalink', () => lavalink?.close?.()],
      ['db', () => closeDatabase(db)],
      ['client', () => client?.destroy?.()],
    ];
    for (const [step, run] of steps) {
      try {
        await run();
      } catch (err) {
        logger?.warn?.({ err, step }, 'Kapanış adımı başarısız');
      }
    }
  }

  return {
    config,
    logger,
    db,
    client,
    lavalink,
    ctx,
    commands,
    components,
    events,
    start,
    stop,
  };
}
