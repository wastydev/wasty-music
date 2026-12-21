import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Events } from 'discord.js';
import { loadConfig } from '../src/config/config.js';
import { openDatabase } from '../src/database/db.js';
import { buildApp } from '../src/app.js';

const ENV = {
  DISCORD_TOKEN: 'test-token-value',
  CLIENT_ID: '123456789012345678',
  LAVALINK_PASSWORD: 'strong-password-value',
};

const CTX_KEYS = [
  'config',
  'logger',
  'text',
  'db',
  'client',
  'settings',
  'playlists',
  'lavalink',
  'voice',
  'nowplaying',
  'music',
  'commands',
  'components',
  'events',
  'clickGuard',
  'startedAt',
  'handleInteraction',
];

function makeTempRawDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'music-app-test-'));
  const dbPath = join(dir, 'app.db');
  const db = openDatabase(dbPath);
  let cleaned = false;
  function cleanup() {
    if (cleaned) {
      return;
    }
    cleaned = true;
    try {
      db.close();
    } catch {
      // stop() tarafından zaten kapatılmış olabilir.
    }
    rmSync(dir, { recursive: true, force: true });
  }
  t.after(cleanup);
  return { db, dbPath, cleanup };
}

function makeFakeClient() {
  const calls = { login: [], destroy: 0, listeners: [] };
  return {
    calls,
    user: { id: 'bot-user' },
    ws: { ping: 0 },
    async login(token) {
      calls.login.push(token);
      return token;
    },
    destroy() {
      calls.destroy += 1;
    },
    on(name, handler) {
      calls.listeners.push({ name, handler, once: false });
    },
    once(name, handler) {
      calls.listeners.push({ name, handler, once: true });
    },
  };
}

function makeFakeLavalink({ failClose = false } = {}) {
  const calls = { close: 0, on: [] };
  return {
    calls,
    on(event, handler) {
      calls.on.push({ event, handler });
      return () => {};
    },
    async resolve() {
      return { type: 'search', tracks: [], playlistName: null };
    },
    async join() {
      return null;
    },
    async leave() {},
    getPlayer() {
      return null;
    },
    getStatus() {
      return { ready: true, nodes: [] };
    },
    async close() {
      calls.close += 1;
      if (failClose) {
        throw new Error('close failed');
      }
    },
  };
}

function makeFakeNowplaying() {
  const calls = { show: 0, refresh: 0, clear: 0, destroy: 0 };
  return {
    calls,
    async show() {
      calls.show += 1;
      return null;
    },
    async refresh() {
      calls.refresh += 1;
      return null;
    },
    async clear() {
      calls.clear += 1;
    },
    destroy() {
      calls.destroy += 1;
    },
  };
}

function makeLogger() {
  const calls = { debug: 0, info: 0, warn: [], error: [] };
  return {
    calls,
    logger: {
      debug() {
        calls.debug += 1;
      },
      info() {
        calls.info += 1;
      },
      warn(...args) {
        calls.warn.push(args);
      },
      error(...args) {
        calls.error.push(args);
      },
    },
  };
}

function makeFakeCommand(name = 'ping') {
  return {
    data: {
      name,
      description: 'test',
      toJSON() {
        return { name, description: 'test' };
      },
    },
    async execute() {},
  };
}

test('buildApp config yükler, migration uygular ve ctx alanlarını doldurur', async (t) => {
  const { db } = makeTempRawDb(t);
  const client = makeFakeClient();
  const lavalink = makeFakeLavalink();
  const nowplaying = makeFakeNowplaying();
  const { logger } = makeLogger();
  const commands = new Map([['ping', makeFakeCommand('ping')]]);
  const components = [];
  const events = [];

  const app = await buildApp({
    env: ENV,
    overrides: { db, logger, client, lavalink, nowplaying, commands, components, events },
  });

  assert.deepEqual(app.config, loadConfig(ENV));
  assert.equal(app.logger, logger);
  assert.equal(app.db, db);
  assert.equal(app.client, client);
  assert.equal(app.lavalink, lavalink);
  assert.equal(app.commands, commands);
  assert.equal(app.components, components);
  assert.equal(app.events, events);
  assert.equal(typeof app.start, 'function');
  assert.equal(typeof app.stop, 'function');

  const migrationTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get();
  assert.ok(migrationTable);
  const applied = db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n;
  assert.ok(applied >= 1);

  for (const key of CTX_KEYS) {
    assert.ok(Object.hasOwn(app.ctx, key), `ctx.${key} eksik`);
  }
  assert.equal(app.ctx.config, app.config);
  assert.equal(app.ctx.logger, logger);
  assert.equal(app.ctx.db, db);
  assert.equal(app.ctx.client, client);
  assert.equal(app.ctx.lavalink, lavalink);
  assert.equal(app.ctx.nowplaying, nowplaying);
  assert.equal(app.ctx.commands, commands);
  assert.equal(app.ctx.components, components);
  assert.deepEqual(app.ctx.events, events);
  assert.equal(typeof app.ctx.settings.get, 'function');
  assert.equal(typeof app.ctx.playlists.list, 'function');
  assert.equal(typeof app.ctx.voice.applyQualityToChannel, 'function');
  assert.equal(typeof app.ctx.music.play, 'function');
  assert.equal(typeof app.ctx.music.handleVoiceStateUpdate, 'function');
  assert.equal(typeof app.ctx.clickGuard.tryAcquire, 'function');
  assert.equal(typeof app.ctx.startedAt, 'number');
  assert.equal(typeof app.ctx.text.errors.generic, 'string');
  assert.equal(typeof app.ctx.handleInteraction, 'function');
});

test('start() login çağırır, stop() idempotent temizlik yapar', async (t) => {
  const { db } = makeTempRawDb(t);
  const client = makeFakeClient();
  const lavalink = makeFakeLavalink();
  const nowplaying = makeFakeNowplaying();
  const { logger } = makeLogger();
  const musicCalls = { destroy: 0 };
  const music = {
    destroy() {
      musicCalls.destroy += 1;
    },
  };

  const app = await buildApp({
    env: ENV,
    overrides: {
      db,
      logger,
      client,
      lavalink,
      nowplaying,
      music,
      commands: new Map(),
      components: [],
      events: [],
    },
  });

  await app.start();
  assert.deepEqual(client.calls.login, [ENV.DISCORD_TOKEN]);

  await app.stop();
  assert.equal(musicCalls.destroy, 1);
  assert.equal(nowplaying.calls.destroy, 1);
  assert.equal(lavalink.calls.close, 1);
  assert.equal(client.calls.destroy, 1);
  assert.equal(db.open, false);

  await assert.doesNotReject(() => app.stop());
  assert.equal(musicCalls.destroy, 1);
  assert.equal(nowplaying.calls.destroy, 1);
  assert.equal(lavalink.calls.close, 1);
  assert.equal(client.calls.destroy, 1);
});

test('start() iki kez çağrıldığında login yalnız bir kez çağrılır', async (t) => {
  const { db } = makeTempRawDb(t);
  const client = makeFakeClient();
  const { logger } = makeLogger();
  const app = await buildApp({
    env: ENV,
    overrides: {
      db,
      logger,
      client,
      lavalink: makeFakeLavalink(),
      nowplaying: makeFakeNowplaying(),
      commands: new Map(),
      components: [],
      events: [],
    },
  });

  await app.start();
  await app.start();
  assert.deepEqual(client.calls.login, [ENV.DISCORD_TOKEN]);
});

test('start() login reddederse hatayı iletir, ikinci denemede login tekrar çağrılır', async (t) => {
  const { db } = makeTempRawDb(t);
  const client = makeFakeClient();
  let attempts = 0;
  client.login = async (token) => {
    attempts += 1;
    client.calls.login.push(token);
    if (attempts === 1) {
      throw new Error('login boom');
    }
    return token;
  };
  const { logger } = makeLogger();
  const app = await buildApp({
    env: ENV,
    overrides: {
      db,
      logger,
      client,
      lavalink: makeFakeLavalink(),
      nowplaying: makeFakeNowplaying(),
      commands: new Map(),
      components: [],
      events: [],
    },
  });

  await assert.rejects(() => app.start(), /login boom/);
  assert.equal(client.calls.login.length, 1);
  await app.start();
  assert.equal(client.calls.login.length, 2);
});

test('stop() bir adım hata verse bile kalan temizliği dener', async (t) => {
  const { db } = makeTempRawDb(t);
  const client = makeFakeClient();
  const lavalink = makeFakeLavalink({ failClose: true });
  const { logger, calls } = makeLogger();

  const app = await buildApp({
    env: ENV,
    overrides: {
      db,
      logger,
      client,
      lavalink,
      nowplaying: null,
      commands: new Map(),
      components: [],
      events: [],
    },
  });

  await assert.doesNotReject(() => app.stop());
  assert.equal(lavalink.calls.close, 1);
  assert.equal(db.open, false);
  assert.equal(client.calls.destroy, 1);
  assert.ok(calls.warn.length >= 1);
  await assert.doesNotReject(() => app.stop());
});

test('override verilmeyen loader lar gerçek komut, bileşen ve event leri yükler', async (t) => {
  const { db } = makeTempRawDb(t);
  const client = makeFakeClient();
  const lavalink = makeFakeLavalink();
  const nowplaying = makeFakeNowplaying();
  const { logger } = makeLogger();

  const app = await buildApp({
    env: ENV,
    overrides: { db, logger, client, lavalink, nowplaying },
  });

  assert.ok(app.commands instanceof Map);
  assert.ok(app.commands.size >= 22, `komut sayısı: ${app.commands.size}`);
  assert.ok(Array.isArray(app.components));
  assert.ok(app.components.length >= 2, `bileşen sayısı: ${app.components.length}`);
  assert.equal(app.events.length, 4);
  assert.equal(typeof app.ctx.music.handleVoiceStateUpdate, 'function');
  assert.equal(client.calls.listeners.length, 4);
  const ready = client.calls.listeners.find((item) => item.name === Events.ClientReady);
  assert.equal(ready.once, true);
  const interaction = client.calls.listeners.find((item) => item.name === Events.InteractionCreate);
  assert.equal(interaction.once, false);
});

test('overrides.nowplaying null kabul edilir, undefined varsayılanı kullanır', async (t) => {
  const first = makeTempRawDb(t);
  const { logger } = makeLogger();
  const appNull = await buildApp({
    env: ENV,
    overrides: {
      db: first.db,
      logger,
      client: makeFakeClient(),
      lavalink: makeFakeLavalink(),
      nowplaying: null,
      commands: new Map(),
      components: [],
      events: [],
    },
  });
  assert.equal(appNull.ctx.nowplaying, null);

  const second = makeTempRawDb(t);
  const appDefault = await buildApp({
    env: ENV,
    overrides: {
      db: second.db,
      logger,
      client: makeFakeClient(),
      lavalink: makeFakeLavalink(),
      nowplaying: undefined,
      commands: new Map(),
      components: [],
      events: [],
    },
  });
  assert.equal(typeof appDefault.ctx.nowplaying.show, 'function');
  assert.equal(typeof appDefault.ctx.nowplaying.refresh, 'function');
  assert.equal(typeof appDefault.ctx.nowplaying.clear, 'function');
  assert.equal(typeof appDefault.ctx.nowplaying.startEphemeral, 'function');
  assert.equal(typeof appDefault.ctx.nowplaying.destroy, 'function');
});

test('buildApp geçersiz env ile reject eder', async () => {
  await assert.rejects(
    () => buildApp({ env: { ...ENV, DISCORD_TOKEN: '' }, overrides: {} }),
    /DISCORD_TOKEN/,
  );
});

test('buildApp kısmi hata durumunda açılmış kaynakları kapatır ve hatayı yeniden fırlatır', async (t) => {
  const { db } = makeTempRawDb(t);
  const client = makeFakeClient();
  const lavalink = makeFakeLavalink();
  const nowplaying = makeFakeNowplaying();
  const { logger } = makeLogger();
  const base = {
    db,
    logger,
    client,
    lavalink,
    nowplaying,
    commands: new Map(),
    components: [],
    events: [],
  };
  const overrides = new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'music') {
        throw new Error('bootstrap boom');
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  await assert.rejects(() => buildApp({ env: ENV, overrides }), /bootstrap boom/);

  assert.equal(lavalink.calls.close, 1);
  assert.equal(client.calls.destroy, 1);
  assert.equal(db.open, false);
  assert.throws(() => db.prepare('SELECT 1'));
});

test('örnek yapılandırma dosyaları gerçek secret, URL veya dış IP içermez', () => {
  const envExample = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  for (const rawLine of envExample.split('\n')) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    assert.match(line, /^[A-Z][A-Z0-9_]*=.*$/, `anahtar satırı bekleniyordu: ${line}`);
  }
  const envMap = new Map();
  for (const rawLine of envExample.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const index = line.indexOf('=');
    envMap.set(line.slice(0, index), line.slice(index + 1));
  }
  assert.equal(envMap.get('DISCORD_TOKEN'), '');
  assert.equal(envMap.get('CLIENT_ID'), '');
  assert.equal(envMap.get('LAVALINK_PASSWORD'), '');
  assert.equal(envMap.get('LAVALINK_HOST'), '127.0.0.1');
  assert.doesNotMatch(envExample, /https?:\/\//);
  assert.doesNotMatch(envExample, /\b\d{17,20}\b/);
  assert.doesNotMatch(envExample, /[A-Za-z0-9_-]{23,}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/);
  for (const [key, value] of envMap) {
    if (/HOST|URL|ENDPOINT/i.test(key) && value !== '') {
      assert.equal(value, '127.0.0.1');
    }
  }

  const applicationYml = readFileSync(
    new URL('../lavalink/application.example.yml', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(applicationYml, /https?:\/\//);
  const ipv4Matches = applicationYml.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? [];
  for (const ip of ipv4Matches) {
    assert.equal(ip, '127.0.0.1', `dış IP örnek dosyada olmamalı: ${ip}`);
  }
  const passwordLine = /^\s+password:\s*(.+)$/m.exec(applicationYml);
  assert.ok(passwordLine);
  assert.equal(passwordLine[1].trim(), '"${LAVALINK_PASSWORD}"');
  assert.doesNotMatch(applicationYml, /clientSecret:\s*"(?!\$\{SPOTIFY_CLIENT_SECRET)/);
  assert.doesNotMatch(applicationYml, /clientId:\s*"(?!\$\{SPOTIFY_CLIENT_ID)/);
  assert.doesNotMatch(applicationYml, /\b\d{17,20}\b/);
});

test('src/index.js dotenv/config import eder', () => {
  const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(source, /import\s+['"]dotenv\/config['"]/);
  assert.match(source, /from\s+['"]\.\/app\.js['"]/);
  assert.match(source, /SIGINT/);
  assert.match(source, /SIGTERM/);
  assert.match(source, /unhandledRejection/);
  assert.match(source, /uncaughtException/);
  assert.match(source, /uncaughtException[\s\S]*?void shutdown\(1\)/);
  assert.match(source, /import\s*\{\s*redact\s*\}\s*from\s*['"]\.\/utils\/redact\.js['"]/);
  assert.ok(!source.includes('SECRET_ENV_KEYS'));
  assert.ok(!source.includes('encodeURIComponent(secret)'));

  const redactSource = readFileSync(new URL('../src/utils/redact.js', import.meta.url), 'utf8');
  assert.match(redactSource, /export function redact\(value, env = process\.env\)/);
  assert.ok(redactSource.includes('encodeURIComponent(secret)'));
  assert.ok(redactSource.includes('[A-Za-z0-9_-]{20,}\\.[A-Za-z0-9_-]{6,}\\.[A-Za-z0-9_-]{20,}'));
  assert.ok(redactSource.includes('discord[_-]?token|lavalink[_-]?password'));
  assert.ok(redactSource.includes('(?!\\[redacted\\])'));
  assert.ok(redactSource.includes('(Bearer|Bot)'));
  assert.ok(
    redactSource.indexOf('AUTH_HEADER_PATTERN)') < redactSource.indexOf('SECRET_KV_PATTERN,'),
  );
});

test('start() eşzamanlı çağrılarda aynı promise i döndürür ve login bir kez çağrılır', async (t) => {
  const { db } = makeTempRawDb(t);
  const client = makeFakeClient();
  let releaseLogin;
  client.login = (token) => {
    client.calls.login.push(token);
    return new Promise((resolve) => {
      releaseLogin = () => resolve(token);
    });
  };
  const { logger } = makeLogger();
  const app = await buildApp({
    env: ENV,
    overrides: {
      db,
      logger,
      client,
      lavalink: makeFakeLavalink(),
      nowplaying: makeFakeNowplaying(),
      commands: new Map(),
      components: [],
      events: [],
    },
  });

  const first = app.start();
  const second = app.start();
  assert.equal(first, second);
  assert.equal(client.calls.login.length, 1);
  releaseLogin();
  const [a, b] = await Promise.allSettled([first, second]);
  assert.equal(a.status, 'fulfilled');
  assert.equal(b.status, 'fulfilled');
  assert.equal(client.calls.login.length, 1);
  assert.deepEqual(client.calls.login, [ENV.DISCORD_TOKEN]);
});

test('start() eşzamanlı reddedilen deneme sonrası sıfırlanır, sonraki çağrı tekrar dener', async (t) => {
  const { db } = makeTempRawDb(t);
  const client = makeFakeClient();
  let attempts = 0;
  let rejectFirst;
  client.login = (token) => {
    attempts += 1;
    client.calls.login.push(token);
    if (attempts === 1) {
      return new Promise((_resolve, reject) => {
        rejectFirst = () => reject(new Error('concurrent login boom'));
      });
    }
    return Promise.resolve(token);
  };
  const { logger } = makeLogger();
  const app = await buildApp({
    env: ENV,
    overrides: {
      db,
      logger,
      client,
      lavalink: makeFakeLavalink(),
      nowplaying: makeFakeNowplaying(),
      commands: new Map(),
      components: [],
      events: [],
    },
  });

  const first = app.start();
  const second = app.start();
  assert.equal(first, second);
  assert.equal(client.calls.login.length, 1);
  rejectFirst();
  const [a, b] = await Promise.allSettled([first, second]);
  assert.equal(a.status, 'rejected');
  assert.equal(b.status, 'rejected');
  assert.match(a.reason.message, /concurrent login boom/);
  assert.equal(b.reason, a.reason);
  assert.equal(client.calls.login.length, 1);

  await app.start();
  assert.equal(client.calls.login.length, 2);
});
