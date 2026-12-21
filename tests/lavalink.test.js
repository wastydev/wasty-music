import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Constants, LoadType, Shoukaku } from 'shoukaku';
import {
  createLavalinkAdapter,
  createPlayerHandle,
  defaultCreateManager,
  reconnectDisconnectedNodes,
} from '../src/integrations/lavalink.js';
import { LavalinkUnavailableError, UserError } from '../src/core/errors.js';
import { getFilterPreset } from '../src/services/filterService.js';
import { text } from '../src/ui/text.js';

function createLoggerStub() {
  const calls = { debug: [], info: [], warn: [], error: [] };
  const logger = {};
  for (const level of Object.keys(calls)) {
    logger[level] = (...args) => calls[level].push(args);
  }
  return { logger, calls };
}

const BASE_CONFIG = {
  lavalink: {
    host: '127.0.0.1',
    port: 2333,
    password: 'super-secret-password',
    nodeName: 'music-lavalink',
  },
};

function rawTrack(n = 1, overrides = {}) {
  return {
    encoded: `enc${n}`,
    info: {
      identifier: `id${n}`,
      isSeekable: true,
      author: `Author ${n}`,
      length: 1000 * n,
      isStream: false,
      position: 0,
      title: `Title ${n}`,
      uri: `https://example.com/${n}`,
      sourceName: 'youtube',
      ...overrides,
    },
  };
}

function expectedQueueTrack(n = 1, overrides = {}) {
  return {
    encoded: `enc${n}`,
    title: `Title ${n}`,
    author: `Author ${n}`,
    uri: `https://example.com/${n}`,
    duration: 1000 * n,
    isStream: false,
    isSeekable: true,
    source: 'youtube',
    thumbnail: null,
    ...overrides,
  };
}

class FakePlayer extends EventEmitter {
  constructor(guildId) {
    super();
    this.guildId = guildId;
    this.calls = [];
    this.position = 0;
    this.ping = null;
  }

  async update(options) {
    this.calls.push(['update', options]);
  }

  async stopTrack() {
    this.calls.push(['stopTrack']);
  }

  async setPaused(paused) {
    this.calls.push(['setPaused', paused]);
  }

  async seekTo(positionMs) {
    this.calls.push(['seekTo', positionMs]);
  }

  async setGlobalVolume(volume) {
    this.calls.push(['setGlobalVolume', volume]);
  }

  async setFilters(filters) {
    this.calls.push(['setFilters', filters]);
  }

  async clearFilters() {
    this.calls.push(['clearFilters']);
  }

  async destroy() {
    this.calls.push(['destroy']);
  }

  playTrack() {
    this.calls.push(['playTrack']);
    return Promise.resolve();
  }
}

class FakeManager extends EventEmitter {
  constructor({ nodes, idealNode, resolveImpl } = {}) {
    super();
    this.nodes = nodes ?? new Map();
    this.idealNode = idealNode;
    this.resolveImpl = resolveImpl;
    this.resolveCalls = [];
    this.joinCalls = [];
    this.leaveCalls = [];
    this.players = new Map();
    this.leaveImpl = null;
    this.joinImpl = null;
  }

  getIdealNode() {
    return this.idealNode;
  }

  async joinVoiceChannel(options) {
    this.joinCalls.push(options);
    if (this.joinImpl) {
      return this.joinImpl(options);
    }
    const player = new FakePlayer(options.guildId);
    this.players.set(options.guildId, player);
    return player;
  }

  async leaveVoiceChannel(guildId) {
    this.leaveCalls.push(guildId);
    if (this.leaveImpl) {
      return this.leaveImpl(guildId);
    }
    return undefined;
  }
}

function makeNode({
  name = 'music-lavalink',
  state = Constants.State.CONNECTED,
  resolveImpl,
} = {}) {
  const resolveCalls = [];
  const disconnectCalls = [];
  const node = {
    name,
    state,
    resolveCalls,
    disconnectCalls,
    rest: {
      resolve: async (query) => {
        resolveCalls.push(query);
        if (resolveImpl) {
          return resolveImpl(query);
        }
        return undefined;
      },
    },
    disconnect(code, reason) {
      disconnectCalls.push({ code, reason });
    },
  };
  return node;
}

function setup({ node, managerOptions = {}, loadTypes = LoadType, config = BASE_CONFIG } = {}) {
  const manager = new FakeManager({ idealNode: node, ...managerOptions });
  const { logger, calls } = createLoggerStub();
  const createManagerCalls = [];
  const adapter = createLavalinkAdapter({
    client: { fakeClient: true },
    config,
    logger,
    loadTypes,
    createManager: (args) => {
      createManagerCalls.push(args);
      return manager;
    },
  });
  return { adapter, manager, logger, calls, createManagerCalls };
}

test('createLavalinkAdapter createManager argümanlarını doğru geçirir', () => {
  const { createManagerCalls } = setup();
  assert.equal(createManagerCalls.length, 1);
  const { client, nodes, options } = createManagerCalls[0];
  assert.deepEqual(client, { fakeClient: true });
  assert.deepEqual(nodes, [
    { name: 'music-lavalink', url: '127.0.0.1:2333', auth: 'super-secret-password' },
  ]);
  assert.deepEqual(options, {
    resume: true,
    resumeTimeout: 60,
    reconnectTries: 60,
    reconnectInterval: 5,
    restTimeout: 10_000,
    moveOnDisconnect: false,
  });
});

test('defaultCreateManager Shoukaku örneği döndürür', () => {
  const client = { once() {}, on() {} };
  const manager = defaultCreateManager({
    client,
    nodes: [{ name: 'music-lavalink', url: '127.0.0.1:2333', auth: 'secret' }],
    options: { resume: true },
  });
  assert.equal(manager instanceof Shoukaku, true);
  assert.equal(manager.connector.client, client);
});

test("manager 'error' listener bağlıdır: emit süreci düşürmez ve logger.error çağrılır", () => {
  const { manager, calls } = setup();
  const err = new Error('node down');
  assert.doesNotThrow(() => manager.emit('error', 'music-lavalink', err));
  assert.equal(calls.error.length, 1);
  const [payload, message] = calls.error[0];
  assert.equal(payload.err, err);
  assert.equal(payload.node, 'music-lavalink');
  assert.equal(typeof message, 'string');
  assert.equal(JSON.stringify(calls.error).includes('super-secret-password'), false);
});

test("manager 'close' ve 'reconnecting' olayları logger.warn ile loglanır", () => {
  const { manager, calls } = setup();
  manager.emit('close', 'music-lavalink', 1006, 'closed');
  manager.emit('reconnecting', 'music-lavalink', 2, 5);
  assert.equal(calls.warn.length, 2);
  const [closePayload] = calls.warn[0];
  assert.equal(closePayload.node, 'music-lavalink');
  assert.equal(closePayload.code, 1006);
  assert.equal(closePayload.reason, 'closed');
  const [reconnectPayload] = calls.warn[1];
  assert.equal(reconnectPayload.node, 'music-lavalink');
  assert.equal(reconnectPayload.tries, 2);
  assert.equal(reconnectPayload.interval, 5);
  assert.equal(JSON.stringify(calls.warn).includes('super-secret-password'), false);
});

test('resolve TRACK tek QueueTrack döner', async () => {
  const node = makeNode({
    resolveImpl: async () => ({ loadType: LoadType.TRACK, data: rawTrack(1) }),
  });
  const { adapter, manager } = setup({ node });

  const result = await adapter.resolve('never gonna give you up');

  assert.deepEqual(manager.resolveCalls, []);
  assert.deepEqual(node.resolveCalls, ['never gonna give you up']);
  assert.deepEqual(result, {
    type: 'track',
    playlistName: null,
    tracks: [expectedQueueTrack(1)],
  });
});

test('resolve TRACK uri ve boolean alanları normalize eder', async () => {
  const raw = rawTrack(2, {
    uri: undefined,
    isStream: 1,
    isSeekable: 0,
  });
  const node = makeNode({ resolveImpl: async () => ({ loadType: LoadType.TRACK, data: raw }) });
  const { adapter } = setup({ node });

  const result = await adapter.resolve('stream');

  assert.equal(result.tracks[0].uri, '');
  assert.equal(result.tracks[0].isStream, true);
  assert.equal(result.tracks[0].isSeekable, false);
  assert.equal(result.tracks[0].duration, 2000);
  assert.equal(result.tracks[0].source, 'youtube');
});

test('resolve TRACK: YouTube video ID 11 karakterse thumbnail türetir', async () => {
  const raw = rawTrack(1, { identifier: 'dQw4w9WgXcQ' });
  const node = makeNode({ resolveImpl: async () => ({ loadType: LoadType.TRACK, data: raw }) });
  const { adapter } = setup({ node });

  const result = await adapter.resolve('https://youtu.be/dQw4w9WgXcQ');
  assert.equal(result.tracks[0].thumbnail, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
});

test('resolve TRACK: artworkUrl varsa doğrudan onu kullanır', async () => {
  const raw = rawTrack(1, {
    identifier: 'dQw4w9WgXcQ',
    artworkUrl: 'https://i.scdn.co/image/abc',
  });
  const node = makeNode({ resolveImpl: async () => ({ loadType: LoadType.TRACK, data: raw }) });
  const { adapter } = setup({ node });

  const result = await adapter.resolve('https://open.spotify.com/track/x');
  assert.equal(result.tracks[0].thumbnail, 'https://i.scdn.co/image/abc');
});

test('resolve PLAYLIST tüm parçaları ve playlistName döner', async () => {
  const node = makeNode({
    resolveImpl: async () => ({
      loadType: LoadType.PLAYLIST,
      data: {
        encoded: 'playlist-enc',
        info: { name: 'Karışık Liste', selectedTrack: 0 },
        tracks: [rawTrack(1), rawTrack(2)],
      },
    }),
  });
  const { adapter } = setup({ node });

  const result = await adapter.resolve('https://example.com/playlist');

  assert.deepEqual(result, {
    type: 'playlist',
    playlistName: 'Karışık Liste',
    tracks: [expectedQueueTrack(1), expectedQueueTrack(2)],
  });
});

test('resolve PLAYLIST info.name yoksa playlistName null döner', async () => {
  const node = makeNode({
    resolveImpl: async () => ({
      loadType: LoadType.PLAYLIST,
      data: { encoded: 'playlist-enc', info: {}, tracks: [rawTrack(1)] },
    }),
  });
  const { adapter } = setup({ node });

  const result = await adapter.resolve('playlist');
  assert.equal(result.type, 'playlist');
  assert.equal(result.playlistName, null);
  assert.equal(result.tracks.length, 1);
});

test('resolve SEARCH tüm sonuçları döner', async () => {
  const node = makeNode({
    resolveImpl: async () => ({
      loadType: LoadType.SEARCH,
      data: [rawTrack(1), rawTrack(2), rawTrack(3)],
    }),
  });
  const { adapter } = setup({ node });

  const result = await adapter.resolve('şarkı');

  assert.deepEqual(result, {
    type: 'search',
    playlistName: null,
    tracks: [expectedQueueTrack(1), expectedQueueTrack(2), expectedQueueTrack(3)],
  });
});

test('resolve EMPTY UserError(noResults) fırlatır', async () => {
  const node = makeNode({
    resolveImpl: async () => ({ loadType: LoadType.EMPTY, data: {} }),
  });
  const { adapter } = setup({ node });

  await assert.rejects(
    () => adapter.resolve('boş'),
    (err) => err instanceof UserError && err.message === text.errors.noResults,
  );
});

test('resolve ERROR hem loadFailed hem noResults içeren UserError fırlatır', async () => {
  const node = makeNode({
    resolveImpl: async () => ({
      loadType: LoadType.ERROR,
      data: { message: 'boom', severity: 'common' },
    }),
  });
  const { adapter } = setup({ node });

  await assert.rejects(
    () => adapter.resolve('hata'),
    (err) =>
      err instanceof UserError &&
      err.message.includes(text.errors.loadFailed) &&
      err.message.includes(text.errors.noResults),
  );
});

test('resolve bilinmeyen loadType UserError(noResults) fırlatır', async () => {
  const node = makeNode({
    resolveImpl: async () => ({ loadType: 'mystery', data: {} }),
  });
  const { adapter } = setup({ node });

  await assert.rejects(
    () => adapter.resolve('bilinmeyen'),
    (err) => err instanceof UserError && err.message === text.errors.noResults,
  );
});

test('resolve ideal node yoksa LavalinkUnavailableError fırlatır', async () => {
  const { adapter } = setup({ node: undefined });

  await assert.rejects(
    () => adapter.resolve('şarkı'),
    (err) =>
      err instanceof LavalinkUnavailableError && err.message === text.errors.lavalinkUnavailable,
  );
});

test('resolve REST hatasınca LavalinkUnavailableError fırlatır', async () => {
  const node = makeNode({
    resolveImpl: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  const { adapter } = setup({ node });

  await assert.rejects(
    () => adapter.resolve('şarkı'),
    (err) =>
      err instanceof LavalinkUnavailableError && err.message === text.errors.lavalinkUnavailable,
  );
});

test('resolve REST undefined dönerse LavalinkUnavailableError fırlatır', async () => {
  const node = makeNode({ resolveImpl: async () => undefined });
  const { adapter } = setup({ node });

  await assert.rejects(
    () => adapter.resolve('şarkı'),
    (err) =>
      err instanceof LavalinkUnavailableError && err.message === text.errors.lavalinkUnavailable,
  );
});

test('resolve loadTypes injectable karşılaştırması kullanır', async () => {
  const customTypes = { TRACK: 'custom-track', PLAYLIST: 'p', SEARCH: 's', EMPTY: 'e', ERROR: 'x' };
  const node = makeNode({
    resolveImpl: async () => ({ loadType: 'custom-track', data: rawTrack(1) }),
  });
  const { adapter } = setup({ node, loadTypes: customTypes });

  const result = await adapter.resolve('özel');
  assert.equal(result.type, 'track');
  assert.equal(result.tracks[0].encoded, 'enc1');
});

test('join doğru joinVoiceChannel argümanlarını geçirir ve aynı guild için tek handle döner', async () => {
  const { adapter, manager } = setup();

  const first = await adapter.join('guild-1', 'shard-0', 'channel-1');
  const second = await adapter.join('guild-1', 'shard-0', 'channel-2');

  assert.equal(first, second);
  assert.equal(manager.joinCalls.length, 1);
  assert.deepEqual(manager.joinCalls[0], {
    guildId: 'guild-1',
    shardId: 'shard-0',
    channelId: 'channel-1',
    deaf: true,
    mute: false,
  });
  assert.equal(adapter.getPlayer('guild-1'), first);
  assert.equal(adapter.getPlayer('guild-2'), null);
});

test('join farklı guild için ayrı handle oluşturur', async () => {
  const { adapter, manager } = setup();

  const first = await adapter.join('guild-1', 'shard-0', 'channel-1');
  const second = await adapter.join('guild-2', 'shard-0', 'channel-2');

  assert.notEqual(first, second);
  assert.equal(manager.joinCalls.length, 2);
  assert.equal(adapter.getPlayer('guild-1'), first);
  assert.equal(adapter.getPlayer('guild-2'), second);
});

test('player olayları adaptör emit payloadlarına köprüler', async () => {
  const { adapter, manager } = setup();
  const received = [];
  for (const event of ['end', 'exception', 'stuck', 'closed']) {
    adapter.on(event, (payload) => received.push({ event, payload }));
  }
  await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');

  const endEvent = { reason: 'FINISHED', track: { encoded: 'enc1' } };
  const exception = { message: 'boom', severity: 'fault' };
  const exceptionEvent = { exception, track: { encoded: 'enc2' } };
  player.emit('end', endEvent);
  player.emit('exception', exceptionEvent);
  player.emit('exception', { exception });
  player.emit('stuck', { track: { encoded: 'enc3' } });
  player.emit('closed', { code: 4006, reason: 'disconnected', byRemote: true });

  assert.deepEqual(received, [
    { event: 'end', payload: { guildId: 'guild-1', reason: 'FINISHED', trackId: 'enc1' } },
    { event: 'exception', payload: { guildId: 'guild-1', error: exception, trackId: 'enc2' } },
    { event: 'exception', payload: { guildId: 'guild-1', error: exception, trackId: null } },
    { event: 'stuck', payload: { guildId: 'guild-1', trackId: 'enc3' } },
    {
      event: 'closed',
      payload: { guildId: 'guild-1', code: 4006, reason: 'disconnected' },
    },
  ]);
  assert.equal(adapter.getPlayer('guild-1'), null);
});

test('exception olayında event.exception yoksa eventin kendisi error olur', async () => {
  const { adapter, manager } = setup();
  const received = [];
  adapter.on('exception', (payload) => received.push(payload));
  await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');

  const event = { track: { encoded: 'enc9' } };
  player.emit('exception', event);

  assert.deepEqual(received, [{ guildId: 'guild-1', error: event, trackId: 'enc9' }]);
});

test('on unsubscribe idempotent çalışır ve bilinmeyen olay RangeError fırlatır', async () => {
  const { adapter, manager } = setup();
  const received = [];
  const unsubscribe = adapter.on('end', (payload) => received.push(payload));
  assert.throws(() => adapter.on('bogus', () => {}), RangeError);

  await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');

  unsubscribe();
  unsubscribe();
  player.emit('end', { reason: 'FINISHED', track: { encoded: 'enc1' } });
  assert.equal(received.length, 0);
});

test('play tek player.update çağrısı yapar ve varsayılanları uygular', async () => {
  const { adapter, manager } = setup();
  const handle = await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');

  await handle.play({ encoded: 'enc1' });

  assert.equal(player.calls.length, 1);
  assert.deepEqual(player.calls[0], [
    'update',
    {
      track: { encoded: 'enc1' },
      position: 0,
      volume: 80,
      filters: {},
      paused: false,
    },
  ]);

  await handle.play({ encoded: 'enc-off' }, { filters: getFilterPreset('off') });
  assert.equal(player.calls.length, 2);
  assert.deepEqual(player.calls[1][1].filters, {});
});

test('play verilen seçeneklerle tek update çağrısı yapar, filtreleri kopyalar', async () => {
  const { adapter, manager } = setup();
  const handle = await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');
  const preset = getFilterPreset('nightcore');

  await handle.play(
    { encoded: 'enc2' },
    { volumePercent: 150, filters: preset, position: 5000, paused: true },
  );

  assert.equal(player.calls.length, 1);
  const [method, options] = player.calls[0];
  assert.equal(method, 'update');
  assert.deepEqual(options, {
    track: { encoded: 'enc2' },
    position: 5000,
    volume: 150,
    filters: { timescale: { speed: 1.2, pitch: 1.2, rate: 1 } },
    paused: true,
  });
  assert.notEqual(options.filters, preset);
  assert.equal(
    player.calls.some(([name]) =>
      ['playTrack', 'setGlobalVolume', 'setFilters', 'setFilterVolume'].includes(name),
    ),
    false,
  );
});

test('oynatma kontrolleri Shoukaku Player metotlarına delege edilir', async () => {
  const { adapter, manager } = setup();
  const handle = await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');

  await handle.stop();
  await handle.pause(true);
  await handle.seek(12345);
  await handle.setVolume(150);
  await handle.setVolume(200);
  await handle.setVolume(-10);

  assert.deepEqual(player.calls, [
    ['stopTrack'],
    ['setPaused', true],
    ['seekTo', 12345],
    ['setGlobalVolume', 150],
    ['setGlobalVolume', 150],
    ['setGlobalVolume', 0],
  ]);
});

test('applyFilters dolu filtrede setFilters, boşta clearFilters çağırır; ses seviyesine dokunmaz', async () => {
  const { adapter, manager } = setup();
  const handle = await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');
  const preset = getFilterPreset('rock');

  await handle.applyFilters(preset, 120);
  await handle.applyFilters({}, 120);
  await handle.applyFilters(undefined, 120);

  assert.deepEqual(player.calls, [['setFilters', preset], ['clearFilters'], ['clearFilters']]);
  assert.equal(typeof player.setFilterVolume, 'undefined');
  assert.equal(
    player.calls.some(([name]) => name === 'setGlobalVolume' || name === 'setFilterVolume'),
    false,
  );
});

test('position ve ping getterları player alanlarını yansıtır', async () => {
  const { adapter, manager } = setup();
  const handle = await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');

  player.position = 42000;
  player.ping = 35;
  assert.equal(handle.position, 42000);
  assert.equal(handle.ping, 35);

  player.position = undefined;
  player.ping = undefined;
  assert.equal(handle.position, 0);
  assert.equal(handle.ping, null);

  player.position = null;
  player.ping = null;
  assert.equal(handle.position, 0);
  assert.equal(handle.ping, null);
});

test('destroy player.destroy çağırır ve player listenerlarını temizler', async () => {
  const { adapter, manager } = setup();
  const received = [];
  adapter.on('end', (payload) => received.push(payload));
  const handle = await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');

  await handle.destroy();

  assert.deepEqual(player.calls, [['destroy']]);
  assert.equal(player.listenerCount('end'), 0);
  assert.equal(player.listenerCount('exception'), 0);
  assert.equal(player.listenerCount('stuck'), 0);
  assert.equal(player.listenerCount('closed'), 0);
  player.emit('end', { reason: 'FINISHED', track: { encoded: 'enc1' } });
  assert.equal(received.length, 0);
});

test('leave leaveVoiceChannel çağırır, handle listenerlarını ve map kaydını temizler', async () => {
  const { adapter, manager } = setup();
  const received = [];
  adapter.on('end', (payload) => received.push(payload));
  await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');

  await adapter.leave('guild-1');

  assert.deepEqual(manager.leaveCalls, ['guild-1']);
  assert.equal(adapter.getPlayer('guild-1'), null);
  assert.equal(player.listenerCount('end'), 0);
  player.emit('end', { reason: 'FINISHED', track: { encoded: 'enc1' } });
  assert.equal(received.length, 0);
});

test('leave hata fırlatsa bile map kaydı temizlenir ve hata dışarı çıkar', async () => {
  const { adapter, manager } = setup();
  const handle = await adapter.join('guild-1', 'shard-0', 'channel-1');
  const player = manager.players.get('guild-1');
  manager.leaveImpl = async () => {
    throw new Error('voice disconnect failed');
  };

  await assert.rejects(() => adapter.leave('guild-1'), /voice disconnect failed/);
  assert.equal(adapter.getPlayer('guild-1'), null);
  assert.equal(player.listenerCount('closed'), 0);
  assert.ok(handle);
});

test('getStatus node durumlarını ve ready değerini döner', () => {
  const connectedNode = makeNode({ name: 'node-a', state: Constants.State.CONNECTED });
  const disconnectedNode = makeNode({ name: 'node-b', state: Constants.State.DISCONNECTED });
  const nodes = new Map([
    ['node-a', connectedNode],
    ['node-b', disconnectedNode],
  ]);
  const { adapter } = setup({ node: connectedNode, managerOptions: { nodes } });

  assert.deepEqual(adapter.getStatus(), {
    ready: true,
    nodes: [
      { name: 'node-a', connected: true, state: Constants.State.CONNECTED },
      { name: 'node-b', connected: false, state: Constants.State.DISCONNECTED },
    ],
  });
});

test('getStatus hiç bağlı node yoksa ready false döner', () => {
  const disconnectedNode = makeNode({ name: 'node-b', state: Constants.State.DISCONNECTED });
  const nodes = new Map([['node-b', disconnectedNode]]);
  const { adapter } = setup({ node: undefined, managerOptions: { nodes } });

  assert.deepEqual(adapter.getStatus(), {
    ready: false,
    nodes: [{ name: 'node-b', connected: false, state: Constants.State.DISCONNECTED }],
  });
});

test('getStatus manager.nodes yoksa boş liste döner', () => {
  const manager = new FakeManager({ idealNode: undefined });
  manager.nodes = undefined;
  const { logger } = createLoggerStub();
  const adapter = createLavalinkAdapter({
    client: {},
    config: BASE_CONFIG,
    logger,
    createManager: () => manager,
  });

  assert.deepEqual(adapter.getStatus(), { ready: false, nodes: [] });
});

test('close tüm handleları destroy eder, node bağlantılarını keser ve hataları yutar', async () => {
  const node = makeNode({ name: 'node-a', state: Constants.State.CONNECTED });
  const nodes = new Map([['node-a', node]]);
  const { adapter, manager, logger, calls } = setup({ node, managerOptions: { nodes } });

  await adapter.join('guild-1', 'shard-0', 'channel-1');
  await adapter.join('guild-2', 'shard-0', 'channel-2');
  const player1 = manager.players.get('guild-1');
  const player2 = manager.players.get('guild-2');
  player1.destroy = async () => {
    player1.calls.push(['destroy']);
    throw new Error('destroy failed');
  };
  node.disconnect = () => {
    node.disconnectCalls.push({ code: 1000, reason: 'shutdown' });
    throw new Error('disconnect failed');
  };

  await adapter.close();

  assert.deepEqual(player1.calls, [['destroy']]);
  assert.deepEqual(player2.calls, [['destroy']]);
  assert.deepEqual(node.disconnectCalls, [{ code: 1000, reason: 'shutdown' }]);
  assert.equal(calls.warn.length, 2);
  assert.equal(adapter.getPlayer('guild-1'), null);
  assert.equal(adapter.getPlayer('guild-2'), null);
  assert.equal(player1.listenerCount('closed'), 0);
  assert.equal(player2.listenerCount('closed'), 0);
  assert.ok(logger);
});

test('close node disconnect desteklenmiyorsa hata sızdırmaz', async () => {
  const node = { name: 'node-a', state: Constants.State.CONNECTED, rest: {} };
  const nodes = new Map([['node-a', node]]);
  const { adapter, calls } = setup({ node, managerOptions: { nodes } });

  await assert.doesNotReject(() => adapter.close());
  assert.equal(calls.warn.length, 1);
});

test('reconnectDisconnectedNodes: yalnız DISCONNECTED node için connect çağırır', () => {
  const connectCalls = [];
  const disconnected = {
    name: 'node-a',
    state: Constants.State.DISCONNECTED,
    connect: () => {
      connectCalls.push('node-a');
      return Promise.resolve();
    },
  };
  const connected = {
    name: 'node-b',
    state: Constants.State.CONNECTED,
    connect: () => {
      connectCalls.push('node-b');
      return Promise.resolve();
    },
  };
  const manager = {
    nodes: new Map([
      ['node-a', disconnected],
      ['node-b', connected],
    ]),
  };
  const { logger, calls } = createLoggerStub();
  assert.equal(reconnectDisconnectedNodes(manager, logger), 1);
  assert.deepEqual(connectCalls, ['node-a']);
  assert.equal(calls.warn.length, 1);
});

test('reconnectDisconnectedNodes: connect reddedilirse warn loglar, throw etmez', async () => {
  const node = {
    name: 'node-a',
    state: Constants.State.DISCONNECTED,
    connect: () => Promise.reject(new Error('hala kapali')),
  };
  const manager = { nodes: new Map([['node-a', node]]) };
  const { logger, calls } = createLoggerStub();
  assert.equal(reconnectDisconnectedNodes(manager, logger), 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.warn.length, 2);
});

test('reconnectDisconnectedNodes: nodes yoksa 0 döner', () => {
  const { logger } = createLoggerStub();
  assert.equal(reconnectDisconnectedNodes({}, logger), 0);
  assert.equal(reconnectDisconnectedNodes(null, logger), 0);
});

test('createPlayerHandle: enjekte now ile zaman ilerledikçe position interpol edilir', () => {
  let current = 1_000;
  const player = new FakePlayer('guild-1');
  const handle = createPlayerHandle(player, { now: () => current });

  assert.equal(handle.position, 0);
  current += 5_000;
  assert.equal(handle.position, 5_000);
  current += 2_000;
  assert.equal(handle.position, 7_000);
});

test('createPlayerHandle: ham player.position değişince anchor yeniden ayarlanır', () => {
  let current = 1_000;
  const player = new FakePlayer('guild-1');
  const handle = createPlayerHandle(player, { now: () => current });

  // Ham pozisyon değişmediği sürece interpolasyon devam eder.
  current += 10_000;
  assert.equal(handle.position, 10_000);

  // Lavalink playerUpdate: ham pozisyon değişti, anchor bu değere ve şimdiki zamana alınır.
  player.position = 9_000;
  assert.equal(handle.position, 9_000);
  current += 1_000;
  assert.equal(handle.position, 10_000);
});

test('createPlayerHandle: pause pozisyonu dondurur, resume anchorı şimdiye alıp devam eder', async () => {
  let current = 0;
  const player = new FakePlayer('guild-1');
  const handle = createPlayerHandle(player, { now: () => current });

  current += 3_000;
  assert.equal(handle.position, 3_000);

  await handle.pause(true);
  current += 5_000;
  assert.equal(handle.position, 3_000);

  await handle.pause(false);
  assert.equal(handle.position, 3_000);
  current += 1_000;
  assert.equal(handle.position, 4_000);

  assert.ok(player.calls.some(([name, arg]) => name === 'setPaused' && arg === true));
  assert.ok(player.calls.some(([name, arg]) => name === 'setPaused' && arg === false));
});

test('createPlayerHandle: play anchorı positiona sıfırlar (varsayılan 0)', async () => {
  let current = 0;
  const player = new FakePlayer('guild-1');
  const handle = createPlayerHandle(player, { now: () => current });

  current += 2_000;
  assert.equal(handle.position, 2_000);

  await handle.play({ encoded: 'enc1' });
  assert.equal(handle.position, 0);
  current += 1_500;
  assert.equal(handle.position, 1_500);

  await handle.play({ encoded: 'enc2' }, { position: 5_000 });
  assert.equal(handle.position, 5_000);
  current += 1_000;
  assert.equal(handle.position, 6_000);
});

test('createPlayerHandle: play paused:true ile başlatılırsa position donuk kalır', async () => {
  let current = 0;
  const player = new FakePlayer('guild-1');
  const handle = createPlayerHandle(player, { now: () => current });

  await handle.play({ encoded: 'enc1' }, { position: 4_000, paused: true });
  assert.equal(handle.position, 4_000);
  current += 3_000;
  assert.equal(handle.position, 4_000);

  await handle.pause(false);
  current += 1_000;
  assert.equal(handle.position, 5_000);
});

test('createPlayerHandle: seek anchorı verilen ms alır', async () => {
  let current = 0;
  const player = new FakePlayer('guild-1');
  const handle = createPlayerHandle(player, { now: () => current });

  current += 1_000;
  await handle.seek(12_345);
  assert.equal(handle.position, 12_345);
  current += 2_000;
  assert.equal(handle.position, 14_345);
  assert.ok(player.calls.some(([name, arg]) => name === 'seekTo' && arg === 12_345));
});

test('createPlayerHandle: destroy onCleanup tam olarak bir kez çağırır', async () => {
  let cleanups = 0;
  const player = new FakePlayer('guild-1');
  const handle = createPlayerHandle(player, {
    onCleanup: () => {
      cleanups += 1;
    },
  });

  await handle.destroy();
  await handle.destroy();
  assert.equal(cleanups, 1);
  assert.deepEqual(player.calls, [['destroy'], ['destroy']]);
});
