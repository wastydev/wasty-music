import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NotFoundError,
  QueueEmptyError,
  UserError,
  ValidationError,
  VoiceError,
} from '../src/core/errors.js';
import { createMusicService } from '../src/services/musicService.js';
import { createSettingsService } from '../src/services/settingsService.js';
import { createPlaylistService } from '../src/services/playlistService.js';
import { text } from '../src/ui/text.js';
import { createFakeLavalink } from './helpers/fakeLavalink.js';
import { createTempDb } from './helpers/tempDb.js';

const GUILD_VOICE = 2; // discord.js ChannelType.GuildVoice
const EMPTY_LEAVE_MS = 60000;
const BOT_ID = 'bot-1';

function createLoggerStub() {
  const calls = { debug: [], info: [], warn: [], error: [] };
  const logger = {};
  for (const level of Object.keys(calls)) {
    logger[level] = (...args) => calls[level].push(args);
  }
  return { logger, calls };
}

function createVoiceStub() {
  const calls = [];
  return {
    calls,
    async applyQualityToChannel(channel, options) {
      calls.push({ channel, options });
      return { changed: false, bitrate: null };
    },
  };
}

function createNowplayingStub() {
  const calls = { show: [], refresh: [], clear: [] };
  function record(method, args) {
    calls[method].push(args);
  }
  return {
    calls,
    show(args) {
      record('show', args);
    },
    refresh(args) {
      record('refresh', args);
    },
    clear(args) {
      record('clear', args);
    },
  };
}

function makeTrack(n, overrides = {}) {
  return {
    encoded: `enc${n}`,
    title: `Title ${n}`,
    author: `Author ${n}`,
    uri: `https://example.com/${n}`,
    duration: 1000 * n,
    isStream: false,
    isSeekable: true,
    source: 'youtube',
    ...overrides,
  };
}

function searchResult(...tracks) {
  return { type: 'search', tracks, playlistName: null };
}

function makeGuild(id, { botVoiceChannelId = null } = {}) {
  const me = {
    id: BOT_ID,
    voice: botVoiceChannelId ? { channel: { id: botVoiceChannelId } } : null,
  };
  return { id, shardId: 0, members: { me } };
}

function makeMember(channelId = 'voice-1') {
  return {
    id: 'user-1',
    voice: channelId === null ? null : { channel: { id: channelId, type: GUILD_VOICE } },
  };
}

function makeChannel(id, { members = [], isVoiceBased = true } = {}) {
  return { id, type: GUILD_VOICE, isVoiceBased: () => isVoiceBased, members };
}

function makeGuildWithChannel(id, channelId, channel) {
  const guild = makeGuild(id);
  guild.channels = { cache: new Map([[channelId, channel]]) };
  return guild;
}

function makeVoiceState({ guildId = 'g1', member = null, channel = null }) {
  return { guild: { id: guildId }, member, channel };
}

function createTimerFake() {
  const timers = [];
  const setTimer = (fn, ms) => {
    const timer = { id: timers.length, fn, ms, cleared: false };
    timers.push(timer);
    return timer;
  };
  const clearTimer = (id) => {
    const timer = timers.find((entry) => entry === id || entry.id === id);
    if (timer) {
      timer.cleared = true;
    }
  };
  return { timers, setTimer, clearTimer };
}

function flush() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function setup({ resolveResult, lookup, createPlayer, now, joinError } = {}) {
  const temp = createTempDb();
  const settings = createSettingsService(temp.db);
  const playlists = createPlaylistService(temp.db);
  const fake = createFakeLavalink({ resolveResult, createPlayer, joinError });
  const voice = createVoiceStub();
  const { logger, calls: logCalls } = createLoggerStub();
  const nowplaying = createNowplayingStub();
  const timers = createTimerFake();
  const service = createMusicService({
    lavalink: fake.adapter,
    settings,
    voice,
    text,
    logger,
    nowplaying,
    playlists,
    lookup:
      lookup ??
      (async () => {
        throw new Error('lookup çağrılmamalı');
      }),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    ...(now === undefined ? {} : { now }),
  });
  return {
    service,
    fake,
    voice,
    nowplaying,
    logCalls,
    settings,
    playlists,
    timers,
    cleanup: temp.cleanup,
  };
}

async function savePlaylist(ctx, userId, guildId, name, uris) {
  await ctx.playlists.saveTracks({
    userId,
    guildId,
    name,
    tracks: uris.map((uri, i) => ({
      title: `T${i}`,
      author: 'A',
      uri,
      duration: 100 * (i + 1),
    })),
  });
}

test('set247: kapalıyken açma kanala bağlanır, ayar kaydedilir, kalite uygulanır', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);

  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });

  assert.equal(ctx.settings.get('g1').stay247, true);
  assert.equal(ctx.settings.get('g1').stayChannelId, 'voice-1');
  assert.equal(ctx.fake.joinCalls.length, 1);
  assert.deepEqual(ctx.fake.joinCalls[0], { guildId: 'g1', shardId: 0, channelId: 'voice-1' });
  assert.equal(ctx.voice.calls.length, 1);
  assert.equal(ctx.voice.calls[0].channel.id, 'voice-1');
  const snap = ctx.service.getSnapshot('g1');
  assert.equal(snap.connected, true);
  assert.equal(snap.voiceChannelId, 'voice-1');
  assert.equal(snap.textChannelId, null);

  await assert.rejects(
    () => ctx.service.set247({ guild, channelId: undefined, enabled: true }),
    (err) => err instanceof ValidationError,
  );
});

test('set247: join hatasında ayar geri alınır ve VoiceError fırlatılır', async (t) => {
  const ctx = setup({ joinError: new Error('join down') });
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);

  await assert.rejects(
    () => ctx.service.set247({ guild, channelId: 'voice-1', enabled: true }),
    (err) => err instanceof VoiceError && err.message === text.errors.joinFailed,
  );
  assert.equal(ctx.settings.get('g1').stay247, false);
  assert.equal(ctx.settings.get('g1').stayChannelId, null);
  assert.equal(ctx.service.getSnapshot('g1').connected, false);
  assert.ok(ctx.logCalls.error.length >= 1);
});

test('set247: kapatma boş kanalda timer planlar', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);

  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });
  ctx.settings.update('g1', { stay247: false });
  await ctx.service.set247({ guild, enabled: false });

  assert.equal(ctx.settings.get('g1').stay247, false);
  assert.equal(ctx.timers.timers.length, 1);
  assert.equal(ctx.timers.timers[0].ms, EMPTY_LEAVE_MS);
  assert.equal(ctx.service.getSnapshot('g1').connected, true);
});

test('Boş kanal + stay247 kapalı → timer planlanır ms=60000; insan gelince iptal', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });
  ctx.settings.update('g1', { stay247: false });

  ctx.service.handleVoiceStateUpdate(
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel }),
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel: null }),
    BOT_ID,
  );
  await flush();

  assert.equal(ctx.timers.timers.length, 1);
  assert.equal(ctx.timers.timers[0].ms, EMPTY_LEAVE_MS);
  assert.equal(ctx.service.getSnapshot('g1').connected, true);

  const human = { id: 'user-1', user: {} };
  const channelWithHuman = makeChannel('voice-1', { members: [human] });
  ctx.service.handleVoiceStateUpdate(
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel: channelWithHuman }),
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel: channelWithHuman }),
    BOT_ID,
  );
  await flush();

  assert.equal(ctx.timers.timers[0].cleared, true);
  assert.equal(ctx.fake.leaveCalls.length, 0);
  assert.equal(ctx.service.getSnapshot('g1').connected, true);
});

test('timer çalıştırılınca lavalink.leave çağrılır ve state silinir', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });
  ctx.settings.update('g1', { stay247: false });

  ctx.service.handleVoiceStateUpdate(
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel }),
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel: null }),
    BOT_ID,
  );
  await flush();

  const timer = ctx.timers.timers[0];
  assert.ok(timer);
  await timer.fn();
  await flush();

  assert.deepEqual(ctx.fake.leaveCalls, ['g1']);
  assert.equal(ctx.service.getSnapshot('g1').connected, false);
});

test('insan sayısı >0 ise timer çalışsa bile ayrılmaz', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });
  ctx.settings.update('g1', { stay247: false });

  ctx.service.handleVoiceStateUpdate(
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel }),
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel: null }),
    BOT_ID,
  );
  await flush();
  channel.members.push({ id: 'user-1', user: {} });

  const timer = ctx.timers.timers[0];
  await timer.fn();
  await flush();

  assert.deepEqual(ctx.fake.leaveCalls, []);
  assert.equal(ctx.service.getSnapshot('g1').connected, true);
});

test('handleVoiceStateUpdate: bot yeni kanala taşınırsa voiceChannelId güncellenir, kalite yeni kanala uygulanır', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel1 = makeChannel('voice-1', { members: [] });
  const channel2 = makeChannel('voice-2', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel1);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });

  ctx.service.handleVoiceStateUpdate(
    makeVoiceState({ guildId: 'g1', member: { id: BOT_ID }, channel: channel1 }),
    makeVoiceState({ guildId: 'g1', member: { id: BOT_ID }, channel: channel2 }),
    BOT_ID,
  );
  await flush();

  assert.equal(ctx.service.getSnapshot('g1').voiceChannelId, 'voice-2');
  assert.ok(ctx.voice.calls.some((call) => call.channel.id === 'voice-2'));
});

test('stay247 açıkken bot kanaldan ayrılırsa state silinir, player.destroy çağrılır, leave çağrılır', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });

  const playerBefore = ctx.fake.players.get('g1');
  assert.ok(playerBefore);

  ctx.service.handleVoiceStateUpdate(
    makeVoiceState({ guildId: 'g1', member: { id: BOT_ID }, channel }),
    makeVoiceState({ guildId: 'g1', member: { id: BOT_ID }, channel: null }),
    BOT_ID,
  );
  await flush();

  assert.equal(ctx.service.getSnapshot('g1').connected, false);
  assert.ok(playerBefore.calls.some(([method]) => method === 'destroy'));
  assert.deepEqual(ctx.fake.leaveCalls, ['g1']);
  assert.equal(ctx.settings.get('g1').stay247, true);
  assert.equal(ctx.timers.timers.length, 0);
});

test('onClientReady: restore edilen idle state /play ile reuse (joinCalls artmaz)', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  ctx.settings.update('g1', { stay247: true, stayChannelId: 'voice-1' });
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  const client = { guilds: { cache: new Map([['g1', guild]]) } };

  const res = await ctx.service.onClientReady(client);
  assert.deepEqual(res, { restored: ['g1'], failed: [] });
  assert.equal(ctx.fake.joinCalls.length, 1);

  const out = await ctx.service.play({
    guild,
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    query: 'a',
  });
  assert.equal(ctx.fake.joinCalls.length, 1);
  assert.equal(out.startedTrack.encoded, 'enc1');
});

test("onClientReady: 3 guild'en biri kanalsız, biri join hatası, biri geçerli", async (t) => {
  const ctx = setup({
    createPlayer: (guildId) => (guildId === 'g3' ? Promise.reject(new Error('boom')) : undefined),
  });
  t.after(ctx.cleanup);
  ctx.settings.update('g1', { stay247: true, stayChannelId: 'voice-1' });
  ctx.settings.update('g2', { stay247: true, stayChannelId: 'voice-missing' });
  ctx.settings.update('g3', { stay247: true, stayChannelId: 'voice-3' });
  const channel1 = makeChannel('voice-1', { members: [] });
  const channel3 = makeChannel('voice-3', { members: [] });
  const guild1 = makeGuildWithChannel('g1', 'voice-1', channel1);
  const guild3 = makeGuildWithChannel('g3', 'voice-3', channel3);
  const client = {
    guilds: {
      cache: new Map([
        ['g1', guild1],
        ['g3', guild3],
      ]),
    },
  };

  const res = await ctx.service.onClientReady(client);
  assert.deepEqual(res.restored, ['g1']);
  assert.deepEqual(res.failed, ['g2', 'g3']);
  assert.ok(ctx.logCalls.warn.length >= 2);
});

test('handleChannelDeleted: eşleşen kanalda temizler, ayar korunur; başka kanalda { cleaned:false }', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });

  const res = ctx.service.handleChannelDeleted('voice-1', 'g1');
  assert.deepEqual(res, { cleaned: true });
  assert.equal(ctx.service.getSnapshot('g1').connected, false);
  assert.equal(ctx.settings.get('g1').stay247, true);
  assert.deepEqual(ctx.service.handleChannelDeleted('voice-1', 'g1'), { cleaned: false });
});

test('playPlaylist: 3 parçadan biri resolve hatası → added:2, failed:1, ilk parça başlar, upcoming 1', async (t) => {
  const ctx = setup({
    lookup: async () => [{ address: '93.184.216.34' }],
    resolveResult: (query) => {
      if (query === 'https://example.com/2') {
        throw new Error('boom');
      }
      const n = Number(query.match(/\d+$/)[0]);
      return searchResult(makeTrack(n));
    },
  });
  t.after(ctx.cleanup);
  await savePlaylist(ctx, 'user-1', 'g1', 'List', [
    'https://example.com/1',
    'https://example.com/2',
    'https://example.com/3',
  ]);

  const res = await ctx.service.playPlaylist({
    guild: makeGuild('g1'),
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    name: 'List',
  });

  assert.equal(res.name, 'List');
  assert.equal(res.added, 2);
  assert.equal(res.failed, 1);
  assert.equal(res.startedTrack.encoded, 'enc1');
  const snap = ctx.service.getSnapshot('g1');
  assert.equal(snap.upcoming.length, 1);
  assert.equal(snap.upcoming[0].encoded, 'enc3');
  assert.deepEqual(ctx.fake.resolveCalls, [
    'https://example.com/1',
    'https://example.com/2',
    'https://example.com/3',
  ]);
});

test('playPlaylist: hepsi hata → UserError(text.errors.noResults)', async (t) => {
  const ctx = setup({
    lookup: async () => [{ address: '93.184.216.34' }],
    resolveResult: () => {
      throw new Error('boom');
    },
  });
  t.after(ctx.cleanup);
  await savePlaylist(ctx, 'user-1', 'g1', 'List', ['https://example.com/1']);

  await assert.rejects(
    () =>
      ctx.service.playPlaylist({
        guild: makeGuild('g1'),
        member: makeMember('voice-1'),
        textChannelId: 'tc-1',
        name: 'List',
      }),
    (err) => err instanceof UserError && err.message === text.errors.noResults,
  );
});

test('playPlaylist: olmayan playlist → NotFoundError', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  await assert.rejects(
    () =>
      ctx.service.playPlaylist({
        guild: makeGuild('g1'),
        member: makeMember('voice-1'),
        textChannelId: 'tc-1',
        name: 'missing',
      }),
    (err) => err instanceof NotFoundError && err.message === text.errors.playlistNotFound,
  );
});

test('playPlaylist: kullanıcı başta kanalda değilse VoiceError(notInVoice)', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  await assert.rejects(
    () =>
      ctx.service.playPlaylist({
        guild: makeGuild('g1'),
        member: makeMember(null),
        textChannelId: 'tc-1',
        name: 'List',
      }),
    (err) => err instanceof VoiceError && err.message === text.errors.notInVoice,
  );
});

test('playPlaylist: uri özel adrese çözülürse failed++ (resolve edilmez)', async (t) => {
  const lookupHosts = [];
  const ctx = setup({
    resolveResult: () => searchResult(makeTrack(1)),
    lookup: async (hostname) => {
      lookupHosts.push(hostname);
      if (hostname === 'internal.example.com') {
        return [{ address: '10.0.0.7' }];
      }
      return [{ address: '93.184.216.34' }];
    },
  });
  t.after(ctx.cleanup);
  await savePlaylist(ctx, 'user-1', 'g1', 'List', [
    'https://internal.example.com/x',
    'https://example.com/1',
  ]);

  const res = await ctx.service.playPlaylist({
    guild: makeGuild('g1'),
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    name: 'List',
  });

  assert.equal(res.added, 1);
  assert.equal(res.failed, 1);
  assert.equal(res.startedTrack.encoded, 'enc1');
  assert.equal(ctx.fake.resolveCalls.length, 1);
  assert.deepEqual(ctx.fake.resolveCalls, ['https://example.com/1']);
  assert.deepEqual(lookupHosts, ['internal.example.com', 'example.com']);
});

test('playPlaylist: resolve askıdayken stop/getSnapshot bloklanmaz', async (t) => {
  let releaseResolve;
  const gate = new Promise((resolve) => {
    releaseResolve = resolve;
  });
  const ctx = setup({
    lookup: async () => [{ address: '93.184.216.34' }],
    resolveResult: () => gate,
  });
  t.after(ctx.cleanup);
  await savePlaylist(ctx, 'user-1', 'g1', 'List', ['https://example.com/1']);

  const pending = ctx.service.playPlaylist({
    guild: makeGuild('g1'),
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    name: 'List',
  });
  await flush();

  assert.equal(ctx.service.getSnapshot('g1').connected, false);
  await assert.rejects(() => ctx.service.stop('g1'), QueueEmptyError);

  releaseResolve(searchResult(makeTrack(1)));
  const res = await pending;
  assert.equal(res.added, 1);
  assert.equal(res.startedTrack.encoded, 'enc1');
});

test('re-join akışından hemen sonra closed emit → yeni state korunur', async (t) => {
  const ctx = setup({
    resolveResult: [searchResult(makeTrack(1)), searchResult(makeTrack(9))],
  });
  t.after(ctx.cleanup);
  const channel1 = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel1);

  const res1 = await ctx.service.play({
    guild,
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    query: 'a',
  });
  assert.equal(res1.startedTrack.encoded, 'enc1');
  guild.members.me.voice = { channel: { id: 'voice-2' } };

  const res2 = await ctx.service.play({
    guild,
    member: makeMember('voice-2'),
    textChannelId: 'tc-2',
    query: 'b',
  });
  assert.equal(res2.startedTrack.encoded, 'enc9');
  assert.equal(ctx.fake.joinCalls.length, 2);

  ctx.fake.emit('closed', { guildId: 'g1', code: 1000, reason: 'left' });
  await flush();

  const snap = ctx.service.getSnapshot('g1');
  assert.equal(snap.connected, true);
  assert.equal(snap.voiceChannelId, 'voice-2');
  assert.equal(snap.current.encoded, 'enc9');
});

test('leaveAndCleanup: state varken temizler, { left:true } döner, leave çağrılır', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });

  const res = await ctx.service.leaveAndCleanup('g1');

  assert.deepEqual(res, { left: true });
  assert.equal(ctx.service.getSnapshot('g1').connected, false);
  assert.deepEqual(ctx.fake.leaveCalls, ['g1']);
  assert.equal(ctx.settings.get('g1').stay247, true);
});

test('leaveAndCleanup: state yokken { left:false } döner, leave best-effort çağrılır', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);

  const res = await ctx.service.leaveAndCleanup('gX');

  assert.deepEqual(res, { left: false });
  assert.deepEqual(ctx.fake.leaveCalls, ['gX']);
});

test("set247 açıldıktan sonra bekleyen boş kanal timer'ı botu atmaz", async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });
  ctx.settings.update('g1', { stay247: false });

  ctx.service.handleVoiceStateUpdate(
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel }),
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel: null }),
    BOT_ID,
  );
  await flush();
  const timer = ctx.timers.timers[0];
  assert.ok(timer);
  assert.equal(timer.ms, EMPTY_LEAVE_MS);

  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });
  assert.equal(ctx.settings.get('g1').stay247, true);
  await timer.fn();
  await flush();

  assert.deepEqual(ctx.fake.leaveCalls, []);
  assert.equal(ctx.service.getSnapshot('g1').connected, true);
  assert.equal(timer.cleared, true);
});

test("timer callback stay247 açıksa ayrılmaz ve timer'ı iptal eder", async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });
  ctx.settings.update('g1', { stay247: false });

  ctx.service.handleVoiceStateUpdate(
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel }),
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel: null }),
    BOT_ID,
  );
  await flush();
  const timer = ctx.timers.timers[0];
  assert.ok(timer);

  // cancelLeave tetiklenmeden ayar doğrudan açılır: run içindeki stay247 kontrolü sınanır.
  ctx.settings.update('g1', { stay247: true });
  await timer.fn();
  await flush();

  assert.equal(timer.cleared, true);
  assert.deepEqual(ctx.fake.leaveCalls, []);
  assert.equal(ctx.service.getSnapshot('g1').connected, true);
});

test('timer callback hata fırlatırsa logger.error yazar ve rejection oluşmaz', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });
  ctx.settings.update('g1', { stay247: false });

  ctx.service.handleVoiceStateUpdate(
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel }),
    makeVoiceState({ guildId: 'g1', member: { id: 'user-1' }, channel: null }),
    BOT_ID,
  );
  await flush();
  const timer = ctx.timers.timers[0];
  assert.ok(timer);

  ctx.settings.get = () => {
    throw new Error('boom');
  };
  const errorsBefore = ctx.logCalls.error.length;
  await assert.doesNotReject(() => timer.fn());
  await flush();

  assert.ok(ctx.logCalls.error.length > errorsBefore);
  assert.deepEqual(ctx.fake.leaveCalls, []);
  assert.equal(ctx.service.getSnapshot('g1').connected, true);
});

test('intentional leave TTL geçince gerçek closed yutulmaz', async (t) => {
  let current = 0;
  const ctx = setup({
    resolveResult: [searchResult(makeTrack(1)), searchResult(makeTrack(9))],
    now: () => current,
  });
  t.after(ctx.cleanup);
  const channel1 = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel1);

  await ctx.service.play({
    guild,
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    query: 'a',
  });
  guild.members.me.voice = { channel: { id: 'voice-2' } };
  await ctx.service.play({
    guild,
    member: makeMember('voice-2'),
    textChannelId: 'tc-2',
    query: 'b',
  });
  assert.equal(ctx.service.getSnapshot('g1').connected, true);

  // closed emit edilmedi; bilinçli leave kaydının TTL'i geçti.
  current += 10_000;
  ctx.fake.emit('closed', { guildId: 'g1', code: 1000, reason: 'left' });
  await flush();

  assert.equal(ctx.service.getSnapshot('g1').connected, false);
});

test('leaveGuild: TTL içinde ardışık kasıtlı ayrılmalar count artırır', async (t) => {
  let current = 0;
  const ctx = setup({
    resolveResult: [
      searchResult(makeTrack(1)),
      searchResult(makeTrack(2)),
      searchResult(makeTrack(3)),
    ],
    now: () => current,
  });
  t.after(ctx.cleanup);
  const channel1 = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel1);

  await ctx.service.play({
    guild,
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    query: 'a',
  });
  guild.members.me.voice = { channel: { id: 'voice-2' } };
  current = 1000;
  await ctx.service.play({
    guild,
    member: makeMember('voice-2'),
    textChannelId: 'tc-2',
    query: 'b',
  });
  guild.members.me.voice = { channel: { id: 'voice-3' } };
  current = 2000;
  await ctx.service.play({
    guild,
    member: makeMember('voice-3'),
    textChannelId: 'tc-3',
    query: 'c',
  });

  current = 3000;
  ctx.fake.emit('closed', { guildId: 'g1', code: 1000, reason: 'left' });
  await flush();
  assert.equal(ctx.service.getSnapshot('g1').connected, true);
  ctx.fake.emit('closed', { guildId: 'g1', code: 1000, reason: 'left' });
  await flush();
  assert.equal(ctx.service.getSnapshot('g1').connected, true);
  ctx.fake.emit('closed', { guildId: 'g1', code: 1000, reason: 'left' });
  await flush();
  assert.equal(ctx.service.getSnapshot('g1').connected, false);
});

test('leaveGuild: TTL ilk çağrıdan hesaplanır, ikinci çağrı pencereyi uzatmaz', async (t) => {
  let current = 0;
  const ctx = setup({
    resolveResult: [
      searchResult(makeTrack(1)),
      searchResult(makeTrack(2)),
      searchResult(makeTrack(3)),
    ],
    now: () => current,
  });
  t.after(ctx.cleanup);
  const channel1 = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel1);

  await ctx.service.play({
    guild,
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    query: 'a',
  });
  guild.members.me.voice = { channel: { id: 'voice-2' } };
  await ctx.service.play({
    guild,
    member: makeMember('voice-2'),
    textChannelId: 'tc-2',
    query: 'b',
  });
  guild.members.me.voice = { channel: { id: 'voice-3' } };
  current = 3000;
  await ctx.service.play({
    guild,
    member: makeMember('voice-3'),
    textChannelId: 'tc-3',
    query: 'c',
  });

  // İlk leave t=0'da; ikinci leave t=3000'de at'ı tazelemez. t=4500 ilk TTL'i aşar.
  current = 4500;
  ctx.fake.emit('closed', { guildId: 'g1', code: 1000, reason: 'left' });
  await flush();

  assert.equal(ctx.service.getSnapshot('g1').connected, false);
});

test('leaveAndCleanup channelById kaydını temizler, paylaşan state varsa korur', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-shared', { members: [] });
  const guild1 = makeGuildWithChannel('g1', 'voice-shared', channel);
  const guild2 = makeGuildWithChannel('g2', 'voice-shared', channel);

  await ctx.service.set247({ guild: guild1, channelId: 'voice-shared', enabled: true });
  await ctx.service.set247({ guild: guild2, channelId: 'voice-shared', enabled: true });
  await ctx.service.leaveAndCleanup('g1');

  // g2 hâlâ aynı kanalı kullanıyor: kanal kaydı korunmalı.
  await ctx.service.set247({ guild: makeGuild('g1'), channelId: 'voice-shared', enabled: true });
  assert.equal(ctx.voice.calls.at(-1).channel, channel);

  await ctx.service.leaveAndCleanup('g1');
  await ctx.service.leaveAndCleanup('g2');
  await ctx.service.set247({ guild: makeGuild('g3'), channelId: 'voice-shared', enabled: true });
  assert.equal(ctx.voice.calls.at(-1).channel, null);
});

test('destroy intentional leave kaydını temizler; sonraki closed gerçek işlenir', async (t) => {
  const ctx = setup({ resolveResult: [searchResult(makeTrack(1)), searchResult(makeTrack(9))] });
  t.after(ctx.cleanup);
  const channel1 = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel1);
  await ctx.service.play({
    guild,
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    query: 'a',
  });
  guild.members.me.voice = { channel: { id: 'voice-2' } };
  await ctx.service.play({
    guild,
    member: makeMember('voice-2'),
    textChannelId: 'tc-2',
    query: 'b',
  });

  ctx.service.destroy();
  const res = await ctx.service.handleClosed('g1');

  assert.deepEqual(res, { ignored: false });
  assert.equal(ctx.service.getSnapshot('g1').connected, false);
});

test("handleChannelDeleted ilgili kanal kaydını channelById'den siler", async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  const channel = makeChannel('voice-1', { members: [] });
  const guild = makeGuildWithChannel('g1', 'voice-1', channel);
  await ctx.service.set247({ guild, channelId: 'voice-1', enabled: true });

  assert.deepEqual(ctx.service.handleChannelDeleted('voice-1', 'g1'), { cleaned: true });

  // guild cache'te kanal yok; channelById da temizlendiği için kalite null kanalla çağrılır.
  await ctx.service.set247({ guild: makeGuild('g1'), channelId: 'voice-1', enabled: true });
  assert.equal(ctx.voice.calls.at(-1).channel, null);
});
