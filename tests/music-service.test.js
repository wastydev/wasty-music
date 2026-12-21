import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LavalinkUnavailableError,
  QueueEmptyError,
  UserError,
  ValidationError,
  VoiceError,
} from '../src/core/errors.js';
import { getFilterPreset } from '../src/services/filterService.js';
import { createMusicService } from '../src/services/musicService.js';
import { createSettingsService } from '../src/services/settingsService.js';
import { text } from '../src/ui/text.js';
import { createFakeLavalink } from './helpers/fakeLavalink.js';
import { createFakePlayer } from './helpers/fakePlayer.js';
import { createTempDb } from './helpers/tempDb.js';

const GUILD_VOICE = 2; // discord.js ChannelType.GuildVoice
const GUILD_STAGE = 13; // discord.js ChannelType.GuildStageVoice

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
  let pendingFailure = null;
  function record(method, args) {
    calls[method].push(args);
    if (pendingFailure && pendingFailure.method === method) {
      const { error } = pendingFailure;
      pendingFailure = null;
      throw error;
    }
  }
  return {
    calls,
    failNext(method, error) {
      pendingFailure = { method, error };
    },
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

function playlistResult(tracks) {
  return { type: 'playlist', tracks, playlistName: 'List' };
}

function makeGuild(id, { botVoiceChannelId = null, shardId = 0 } = {}) {
  const me = {
    id: 'bot-1',
    voice: botVoiceChannelId ? { channel: { id: botVoiceChannelId } } : null,
  };
  return { id, shardId, members: { me } };
}

function makeMember(channelId = 'voice-1', channelType = GUILD_VOICE) {
  return {
    id: 'user-1',
    voice: channelId === null ? null : { channel: { id: channelId, type: channelType } },
  };
}

/**
 * Sahte timer kaydı: `{ id, fn, ms, cleared }` objeleri döndürür; `clearTimer`
 * çağrılan timer'ı `cleared: true` olarak işaretler (tests/voice-lifecycle.test.js
 * createTimerFake deseni).
 */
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

function setup({
  resolveResult,
  resolveError,
  joinError,
  player,
  createPlayer,
  lookup,
  random,
  nowplayingUpdateMs,
} = {}) {
  const temp = createTempDb();
  const settings = createSettingsService(temp.db);
  const fake = createFakeLavalink({ resolveResult, resolveError, joinError, player, createPlayer });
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
    lookup:
      lookup ??
      (async () => {
        throw new Error('lookup bu testte çağrılmamalı');
      }),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    ...(nowplayingUpdateMs === undefined ? {} : { nowplayingUpdateMs }),
    ...(random === undefined ? {} : { random }),
  });
  return {
    service,
    fake,
    voice,
    nowplaying,
    logCalls,
    settings,
    timers,
    cleanup: temp.cleanup,
  };
}

const G1 = makeGuild('g1');
const G2 = makeGuild('g2');
const MEMBER = makeMember('voice-1');

test('play: ses kanalında olmayan üye VoiceError alır, resolve çağrılmaz', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  await assert.rejects(
    () =>
      ctx.service.play({
        guild: G1,
        member: makeMember(null),
        textChannelId: 'tc-1',
        query: 'lofi',
      }),
    (err) => err instanceof VoiceError && err.message === text.errors.notInVoice,
  );
  assert.deepEqual(ctx.fake.resolveCalls, []);
  assert.deepEqual(ctx.fake.joinCalls, []);
});

test('play: stage kanalı VoiceError(stageChannel) döndürür', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  await assert.rejects(
    () =>
      ctx.service.play({
        guild: G1,
        member: makeMember('stage-1', GUILD_STAGE),
        textChannelId: 'tc-1',
        query: 'lofi',
      }),
    (err) => err instanceof VoiceError && err.message === text.errors.stageChannel,
  );
  assert.deepEqual(ctx.fake.resolveCalls, []);
});

test('play: bot başka ses kanalındaysa wrongVoiceChannel', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  await assert.rejects(
    () =>
      ctx.service.play({
        guild: makeGuild('g1', { botVoiceChannelId: 'voice-other' }),
        member: MEMBER,
        textChannelId: 'tc-1',
        query: 'lofi',
      }),
    (err) => err instanceof VoiceError && err.message === text.errors.wrongVoiceChannel,
  );
  assert.deepEqual(ctx.fake.resolveCalls, []);
});

test('play: boş sorgu ValidationError(emptyQuery)', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  await assert.rejects(
    () => ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: '   ' }),
    (err) => err instanceof ValidationError && err.message === text.errors.emptyQuery,
  );
  assert.deepEqual(ctx.fake.resolveCalls, []);
});

test('play: engelli/geçersiz URL liste ValidationError(invalidUrl) ve resolve çağrılmaz', async (t) => {
  for (const badUrl of ['http://127.0.0.1/x', 'file:///x', 'http://example.com/a.flac']) {
    const ctx = setup({});
    t.after(ctx.cleanup);
    await assert.rejects(
      () => ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: badUrl }),
      (err) => err instanceof ValidationError && err.message === text.errors.invalidUrl,
    );
    assert.deepEqual(ctx.fake.resolveCalls, [], badUrl);
  }
});

test('play: DNS özel adres döndürünce URL ValidationError(invalidUrl) ve resolve çağrılmaz', async (t) => {
  const ctx = setup({
    lookup: async () => [{ address: '10.0.0.7' }],
  });
  t.after(ctx.cleanup);
  await assert.rejects(
    () =>
      ctx.service.play({
        guild: G1,
        member: MEMBER,
        textChannelId: 'tc-1',
        query: 'https://private.test/x',
      }),
    (err) => err instanceof ValidationError && err.message === text.errors.invalidUrl,
  );
  assert.deepEqual(ctx.fake.resolveCalls, []);
});

test('play: arama sorgusu ytsearch önekiyle çözümlenir ve ilk parça başlar', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1), makeTrack(2)) });
  t.after(ctx.cleanup);
  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'night lofi',
  });

  assert.deepEqual(ctx.fake.resolveCalls, ['ytsearch:night lofi']);
  assert.equal(ctx.fake.joinCalls.length, 1);
  assert.deepEqual(ctx.fake.joinCalls[0], { guildId: 'g1', shardId: 0, channelId: 'voice-1' });
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 0);
  assert.equal(res.startedTrack.encoded, 'enc1');
  assert.equal(res.current.encoded, 'enc1');
  assert.equal(res.queueSize, 1);

  const player = ctx.fake.players.get('g1');
  assert.ok(player);
  assert.deepEqual(player.calls[0], [
    'play',
    res.startedTrack,
    { volumePercent: 80, filters: {}, paused: false },
  ]);

  assert.equal(ctx.voice.calls.length, 1);
  assert.equal(ctx.voice.calls[0].channel.id, 'voice-1');
  assert.equal(ctx.voice.calls[0].options.autoMaxBitrate, true);
  assert.equal(ctx.voice.calls[0].options.botMember, G1.members.me);
  assert.equal(typeof ctx.voice.calls[0].options.logger.warn, 'function');

  assert.equal(ctx.nowplaying.calls.show.length, 1);
  assert.equal(ctx.nowplaying.calls.show[0].guildId, 'g1');
  assert.equal(ctx.nowplaying.calls.show[0].channelId, 'tc-1');
  assert.equal(ctx.nowplaying.calls.show[0].track.encoded, 'enc1');
  assert.equal(ctx.nowplaying.calls.show[0].snapshot.current.encoded, 'enc1');

  const snap = ctx.service.getSnapshot('g1');
  assert.deepEqual(snap, {
    connected: true,
    voiceChannelId: 'voice-1',
    textChannelId: 'tc-1',
    current: res.startedTrack,
    upcoming: [],
    loop: 'off',
    volume: 80,
    filter: 'off',
    paused: false,
    position: 0,
    ping: 42,
    queueSize: 1,
  });
});

test('play: "lofi: night" araması ytsearch:lofi: night ile çözülür ve ilk parça başlar', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'lofi: night',
  });

  assert.deepEqual(ctx.fake.resolveCalls, ['ytsearch:lofi: night']);
  assert.equal(res.added, 1);
  assert.equal(res.startedTrack.encoded, 'enc1');
  assert.equal(res.current.encoded, 'enc1');
});

test('play: ikinci çağrı kuyruğa ekler, startedTrack null kalır', async (t) => {
  const ctx = setup({
    resolveResult: [searchResult(makeTrack(1)), searchResult(makeTrack(2))],
  });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'b',
  });

  assert.equal(res.added, 1);
  assert.equal(res.startedTrack, null);
  assert.equal(res.current.encoded, 'enc1');
  assert.equal(res.queueSize, 2);
  assert.equal(res.addedTracks.length, 1);
  assert.equal(res.addedTracks[0].encoded, 'enc2');

  const player = ctx.fake.players.get('g1');
  assert.equal(player.calls.filter(([method]) => method === 'play').length, 1);
  assert.equal(ctx.fake.joinCalls.length, 1);
  assert.equal(ctx.voice.calls.length, 1);
});

test('play: çözümlenen parçalar requesterId taşır', async (t) => {
  const ctx = setup({
    resolveResult: [searchResult(makeTrack(1)), searchResult(makeTrack(2))],
  });
  t.after(ctx.cleanup);
  const first = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'a',
  });
  assert.equal(first.startedTrack.requesterId, 'user-1');
  assert.equal(first.addedTracks[0].requesterId, 'user-1');

  const second = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'b',
  });
  assert.equal(second.startedTrack, null);
  assert.equal(second.addedTracks[0].requesterId, 'user-1');
  assert.equal(second.current.requesterId, 'user-1');
  assert.equal(ctx.service.getSnapshot('g1').upcoming[0].requesterId, 'user-1');
});

test('play: next:true parçayı kuyruğun başına ekler, position 1 döner', async (t) => {
  const ctx = setup({
    resolveResult: [
      searchResult(makeTrack(1)),
      playlistResult([makeTrack(2), makeTrack(3)]),
      searchResult(makeTrack(9)),
    ],
  });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const queued = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'list',
  });
  assert.equal(queued.added, 2);
  assert.equal(queued.startedTrack, null);
  assert.equal(queued.position, 3);
  assert.deepEqual(
    ctx.service.getSnapshot('g1').upcoming.map((track) => track.encoded),
    ['enc2', 'enc3'],
  );

  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'c',
    next: true,
  });
  assert.equal(res.added, 1);
  assert.equal(res.startedTrack, null);
  assert.equal(res.position, 1);
  assert.equal(res.queueSize, 4);
  assert.equal(res.addedTracks[0].requesterId, 'user-1');
  assert.deepEqual(
    ctx.service.getSnapshot('g1').upcoming.map((track) => track.encoded),
    ['enc9', 'enc2', 'enc3'],
  );
  // Çalan parça değişmedi.
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc1');
});

test('play: next:true boş kuyrukta yine başlar ve position 1 döner', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'a',
    next: true,
  });
  assert.equal(res.startedTrack.encoded, 'enc1');
  assert.equal(res.position, 1);
  assert.equal(res.queueSize, 1);
  assert.equal(res.startedTrack.requesterId, 'user-1');
});

test('play: next verilmezse position kuyruk boyutu olur', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'a',
  });
  assert.equal(res.position, 1);
  assert.equal(res.queueSize, 1);
});

test('play: state aynı kanaldaysa yeniden join çağrılmaz, textChannelId güncellenir', async (t) => {
  const ctx = setup({ resolveResult: [searchResult(makeTrack(1)), searchResult(makeTrack(2))] });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-2', query: 'b' });

  assert.equal(ctx.fake.joinCalls.length, 1);
  assert.equal(ctx.voice.calls.length, 1);
  assert.equal(ctx.service.getSnapshot('g1').textChannelId, 'tc-2');
});

test('play: farklı ses kanalına geçince eski bağlantı ve kuyruk tamamen bırakılır', async (t) => {
  const ctx = setup({
    resolveResult: [playlistResult([makeTrack(1), makeTrack(2)]), searchResult(makeTrack(9))],
  });
  t.after(ctx.cleanup);
  const guild = makeGuild('g1', { botVoiceChannelId: 'voice-1' });
  const first = await ctx.service.play({
    guild,
    member: makeMember('voice-1'),
    textChannelId: 'tc-1',
    query: 'a',
  });
  assert.equal(first.current.encoded, 'enc1');
  const oldPlayer = ctx.fake.players.get('g1');
  assert.ok(oldPlayer);

  // Bot kanalını kalksın, üye c2'ye geçsin; bu yüzden wrongVoiceChannel tetiklenmez.
  guild.members.me.voice.channel = null;
  const res = await ctx.service.play({
    guild,
    member: makeMember('voice-2'),
    textChannelId: 'tc-2',
    query: 'b',
  });

  assert.deepEqual(ctx.fake.leaveCalls, ['g1']);
  assert.ok(oldPlayer.calls.some(([method]) => method === 'destroy'));
  assert.equal(ctx.fake.joinCalls.length, 2);
  assert.deepEqual(ctx.fake.joinCalls[1], { guildId: 'g1', shardId: 0, channelId: 'voice-2' });
  const newPlayer = ctx.fake.players.get('g1');
  assert.notEqual(newPlayer, oldPlayer);
  assert.ok(
    newPlayer.calls.some(([method, track]) => method === 'play' && track.encoded === 'enc9'),
  );

  assert.equal(res.added, 1);
  assert.equal(res.startedTrack.encoded, 'enc9');
  const snap = ctx.service.getSnapshot('g1');
  assert.equal(snap.connected, true);
  assert.equal(snap.voiceChannelId, 'voice-2');
  assert.equal(snap.textChannelId, 'tc-2');
  assert.equal(snap.current.encoded, 'enc9');
  assert.deepEqual(snap.upcoming, []);
  assert.equal(snap.queueSize, 1);
});

test('play: playlist tüm parçaları ekler', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]) });
  t.after(ctx.cleanup);
  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'url',
  });

  assert.equal(res.added, 3);
  assert.equal(res.startedTrack.encoded, 'enc1');
  assert.equal(res.queueSize, 3);
  assert.deepEqual(
    ctx.service.getSnapshot('g1').upcoming.map((track) => track.encoded),
    ['enc2', 'enc3'],
  );
});

test('play: kuyruk 500 sınırında skipped raporlar', async (t) => {
  const many = Array.from({ length: 501 }, (_, i) => makeTrack(i + 1));
  const ctx = setup({ resolveResult: playlistResult(many) });
  t.after(ctx.cleanup);
  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'big',
  });

  assert.equal(res.added, 500);
  assert.equal(res.skipped, 1);
  assert.equal(res.queueSize, 500);
});

test('play: public https URL doğrudan resolve edilir', async (t) => {
  const ctx = setup({
    resolveResult: searchResult(makeTrack(1)),
    lookup: async () => [{ address: '93.184.216.34' }],
  });
  t.after(ctx.cleanup);
  await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'https://www.youtube.com/watch?v=abc',
  });
  assert.deepEqual(ctx.fake.resolveCalls, ['https://www.youtube.com/watch?v=abc']);
});

test('play: public URL DNS lookup hostname ve {all:true, verbatim:true} ile çağrılır', async (t) => {
  const lookupCalls = [];
  const ctx = setup({
    resolveResult: searchResult(makeTrack(1)),
    lookup: async (hostname, options) => {
      lookupCalls.push({ hostname, options });
      return [{ address: '93.184.216.34' }];
    },
  });
  t.after(ctx.cleanup);
  await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'https://example.com/a.mp3',
  });

  assert.equal(lookupCalls.length, 1);
  assert.equal(lookupCalls[0].hostname, 'example.com');
  assert.deepEqual(lookupCalls[0].options, { all: true, verbatim: true });
  assert.equal(ctx.fake.resolveCalls.length, 1);
  assert.equal(ctx.fake.resolveCalls[0], 'https://example.com/a.mp3');
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc1');
});

test('play: player.play reddederse playbackFailed, hayalet current kalmaz, sonraki play yeniden dener', async (t) => {
  const player = createFakePlayer();
  player.failNext('play', new Error('boom'));
  const ctx = setup({
    resolveResult: [searchResult(makeTrack(1)), searchResult(makeTrack(2))],
    createPlayer: () => player,
  });
  t.after(ctx.cleanup);

  await assert.rejects(
    () => ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' }),
    (err) => err instanceof UserError && err.message === text.errors.playbackFailed,
  );

  const snap = ctx.service.getSnapshot('g1');
  assert.equal(snap.current, null);
  assert.equal(snap.queueSize, 0);
  assert.equal(ctx.nowplaying.calls.clear.length, 1);

  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'b',
  });
  assert.equal(res.startedTrack.encoded, 'enc2');
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');
});

test('play: nowplaying.show fırlatırsa çalma devam eder ve warn yazılır', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  ctx.nowplaying.failNext('show', new Error('ui down'));
  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'a',
  });

  assert.equal(res.startedTrack.encoded, 'enc1');
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc1');
  assert.ok(ctx.logCalls.warn.length >= 1);
});

test('play: resolve LavalinkUnavailableError ile reddedilirse hata aynen yukarı çıkar', async (t) => {
  const resolveError = new LavalinkUnavailableError(text.errors.lavalinkUnavailable);
  const ctx = setup({ resolveError });
  t.after(ctx.cleanup);
  await assert.rejects(
    () => ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'lofi' }),
    (err) => err === resolveError,
  );
  assert.equal(ctx.fake.resolveCalls.length, 1);
  assert.deepEqual(ctx.fake.joinCalls, []);
});

test('pause/resume: changed değeri döner ve refresh çağrılır', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const player = ctx.fake.players.get('g1');
  const refreshBefore = ctx.nowplaying.calls.refresh.length;

  assert.deepEqual(await ctx.service.pause('g1'), { changed: true, paused: true });
  assert.ok(player.calls.some(([method, arg]) => method === 'pause' && arg === true));
  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 1);
  assert.deepEqual(await ctx.service.pause('g1'), { changed: false, paused: true });
  assert.deepEqual(await ctx.service.resume('g1'), { changed: true, paused: false });
  assert.deepEqual(await ctx.service.resume('g1'), { changed: false, paused: false });
  assert.ok(player.calls.some(([method, arg]) => method === 'pause' && arg === false));
});

test('pause: çalan yoksa QueueEmptyError', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await assert.rejects(() => ctx.service.pause('g1'), QueueEmptyError);

  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await ctx.service.skip('g1');
  await assert.rejects(() => ctx.service.pause('g1'), QueueEmptyError);
});

test('pause: refresh fırlatırsa hata yutulur, durum değişir ve warn yazılır', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  ctx.nowplaying.failNext('refresh', new Error('ui down'));

  assert.deepEqual(await ctx.service.pause('g1'), { changed: true, paused: true });
  assert.equal(ctx.service.getSnapshot('g1').paused, true);
  assert.ok(ctx.logCalls.warn.length >= 1);
});

test('skip: sıradakine geçer ve stopped end olayı yok sayılır', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const player = ctx.fake.players.get('g1');
  const res = await ctx.service.skip('g1');
  assert.deepEqual(res, {
    skipped: 1,
    next: { ...makeTrack(2), requesterId: 'user-1' },
    queueSize: 2,
  });
  assert.ok(player.calls.some(([method]) => method === 'stop'));
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');

  assert.deepEqual(await ctx.service.handleTrackEnd('g1', 'stopped', 'enc1'), { ignored: true });
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');
});

test('skip: loop=track iken bile sıradakine geçer', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await ctx.service.setLoop('g1', 'track');

  const res = await ctx.service.skip('g1');
  assert.equal(res.next.encoded, 'enc2');
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');
});

test('skip: amount sıradaki sayısından büyükse kuyruk boşalır ve next null döner', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const clearBefore = ctx.nowplaying.calls.clear.length;
  const res = await ctx.service.skip('g1', 5);
  assert.deepEqual(res, { skipped: 3, next: null, queueSize: 0 });

  const snap = ctx.service.getSnapshot('g1');
  assert.equal(snap.current, null);
  assert.equal(snap.paused, false);
  assert.equal(ctx.nowplaying.calls.clear.length, clearBefore + 1);
});

test('skip: amount 0, kesirli ve 50 üstü RangeError fırlatır', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  assert.throws(() => ctx.service.skip('g1', 0), RangeError);
  assert.throws(() => ctx.service.skip('g1', 1.5), RangeError);
  assert.throws(() => ctx.service.skip('g1', 51), RangeError);
});

test('stop: current/kuyruk/loop/filter sıfırlanır, player temizlenir, kanaldan ayrılmaz', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await ctx.service.setLoop('g1', 'queue');
  await ctx.service.setFilter('g1', 'bassboost');

  const player = ctx.fake.players.get('g1');
  assert.deepEqual(await ctx.service.stop('g1'), { stopped: true });

  const snap = ctx.service.getSnapshot('g1');
  assert.equal(snap.current, null);
  assert.deepEqual(snap.upcoming, []);
  assert.equal(snap.loop, 'off');
  assert.equal(snap.filter, 'off');
  assert.equal(snap.paused, false);
  assert.equal(snap.queueSize, 0);
  assert.equal(snap.connected, true);

  assert.ok(player.calls.some(([method]) => method === 'stop'));
  const applyCall = player.calls.filter(([method]) => method === 'applyFilters').pop();
  assert.deepEqual(applyCall, ['applyFilters', {}, 80]);
  assert.ok(ctx.nowplaying.calls.clear.length >= 1);
  assert.deepEqual(ctx.fake.leaveCalls, []);
});

test('seek: stream ve seek edilemeyen parça notSeekable döndürür', async (t) => {
  const streamCtx = setup({
    resolveResult: searchResult(makeTrack(1, { isStream: true, isSeekable: false })),
  });
  t.after(streamCtx.cleanup);
  await streamCtx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await assert.rejects(
    () => streamCtx.service.seek('g1', 100),
    (err) => err instanceof UserError && err.message === text.errors.notSeekable,
  );

  const ctx = setup({ resolveResult: searchResult(makeTrack(1, { isSeekable: false })) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await assert.rejects(
    () => ctx.service.seek('g1', 100),
    (err) => err instanceof UserError && err.message === text.errors.notSeekable,
  );
});

test('seek: sınır dışı değer invalidDuration, geçerli değer player.seek çağırır', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  await assert.rejects(
    () => ctx.service.seek('g1', -1),
    (err) => err instanceof ValidationError && err.message === text.errors.invalidDuration,
  );
  await assert.rejects(() => ctx.service.seek('g1', 1001), ValidationError);
  await assert.rejects(() => ctx.service.seek('g1', Number.NaN), ValidationError);
  await assert.rejects(() => ctx.service.seek('g1', 'x'), ValidationError);

  assert.deepEqual(await ctx.service.seek('g1', 500), { position: 500 });
  const player = ctx.fake.players.get('g1');
  assert.ok(player.calls.some(([method, arg]) => method === 'seek' && arg === 500));
});

test('setVolume: sınırlar ValidationError, geçerli değer player ve snapshot günceller', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  assert.throws(
    () => ctx.service.setVolume('g1', 151),
    (err) => err instanceof ValidationError && err.message === text.errors.invalidVolume,
  );
  assert.throws(() => ctx.service.setVolume('g1', -1), ValidationError);
  assert.throws(() => ctx.service.setVolume('g1', 80.5), ValidationError);

  const refreshBefore = ctx.nowplaying.calls.refresh.length;
  assert.deepEqual(await ctx.service.setVolume('g1', 100), { volume: 100 });
  const player = ctx.fake.players.get('g1');
  assert.ok(player.calls.some(([method, arg]) => method === 'setVolume' && arg === 100));
  assert.equal(ctx.service.getSnapshot('g1').volume, 100);
  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 1);

  await ctx.service.skip('g1');
  const playCall = player.calls.find(
    ([method, track]) => method === 'play' && track.encoded === 'enc2',
  );
  assert.equal(playCall[2].volumePercent, 100);
});

test('setLoop: geçersiz mod ValidationError, geçerli mod queue günceller', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  assert.throws(
    () => ctx.service.setLoop('g1', 'loud'),
    (err) => err instanceof ValidationError && err.message === text.errors.invalidLoop,
  );

  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const refreshBefore = ctx.nowplaying.calls.refresh.length;
  assert.deepEqual(await ctx.service.setLoop('g1', 'track'), { loop: 'track' });
  assert.equal(ctx.service.getSnapshot('g1').loop, 'track');
  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 1);
});

test('setFilter: bilinmeyen filtre ValidationError(invalidFilter)', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await assert.rejects(
    () => ctx.service.setFilter('g1', 'wubble'),
    (err) => err instanceof ValidationError && err.message === text.errors.invalidFilter,
  );
});

test('setFilter: geçerli filtre player.applyFilters ile uygulanır', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const player = ctx.fake.players.get('g1');
  const refreshBefore = ctx.nowplaying.calls.refresh.length;
  assert.deepEqual(await ctx.service.setFilter('g1', 'bassboost'), { filter: 'bassboost' });
  const applyCall = player.calls.filter(([method]) => method === 'applyFilters').pop();
  assert.deepEqual(applyCall, ['applyFilters', getFilterPreset('bassboost'), 80]);
  assert.equal(ctx.service.getSnapshot('g1').filter, 'bassboost');
  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 1);

  await ctx.service.setFilter('g1', 'off');
  const offCall = player.calls.filter(([method]) => method === 'applyFilters').pop();
  assert.deepEqual(offCall, ['applyFilters', {}, 80]);
  assert.equal(ctx.service.getSnapshot('g1').filter, 'off');
});

test('shuffle: random=()=>0 ile deterministik sıralama', async (t) => {
  const ctx = setup({
    resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3), makeTrack(4)]),
    random: () => 0,
  });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const refreshBefore = ctx.nowplaying.calls.refresh.length;
  assert.deepEqual(await ctx.service.shuffle('g1'), { count: 3 });
  assert.deepEqual(
    ctx.service.getSnapshot('g1').upcoming.map((track) => track.encoded),
    ['enc3', 'enc4', 'enc2'],
  );
  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 1);
});

test('remove: 1 tabanlı konumla parça çıkarır, sınır dışı invalidPosition', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  await assert.rejects(
    () => ctx.service.remove('g1', 0),
    (err) => err instanceof ValidationError && err.message === text.errors.invalidPosition,
  );
  await assert.rejects(() => ctx.service.remove('g1', 3), ValidationError);
  await assert.rejects(() => ctx.service.remove('g1', '1'), ValidationError);

  const res = await ctx.service.remove('g1', 1);
  assert.equal(res.removed.encoded, 'enc2');
  assert.equal(res.remaining, 1);
  assert.deepEqual(
    ctx.service.getSnapshot('g1').upcoming.map((track) => track.encoded),
    ['enc3'],
  );
});

test('clear: tüm kuyruğu temizler', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  assert.deepEqual(await ctx.service.clear('g1'), { cleared: 2 });
  assert.deepEqual(ctx.service.getSnapshot('g1').upcoming, []);
});

test('state yokken kontrol metotları QueueEmptyError fırlatır', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  await assert.rejects(() => ctx.service.stop('gX'), QueueEmptyError);
  await assert.rejects(() => ctx.service.seek('gX', 100), QueueEmptyError);
  await assert.rejects(() => ctx.service.setVolume('gX', 50), QueueEmptyError);
  await assert.rejects(() => ctx.service.setLoop('gX', 'track'), QueueEmptyError);
  await assert.rejects(() => ctx.service.setFilter('gX', 'bassboost'), QueueEmptyError);
  await assert.rejects(() => ctx.service.shuffle('gX'), QueueEmptyError);
  await assert.rejects(() => ctx.service.remove('gX', 1), QueueEmptyError);
  await assert.rejects(() => ctx.service.clear('gX'), QueueEmptyError);
  assert.throws(() => ctx.service.nowplaying('gX'), QueueEmptyError);
});

test('getSnapshot: state yokken varsayılan boş snapshot döner', (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  assert.deepEqual(ctx.service.getSnapshot('gX'), {
    connected: false,
    voiceChannelId: null,
    textChannelId: null,
    current: null,
    upcoming: [],
    loop: 'off',
    volume: 80,
    filter: 'off',
    paused: false,
    position: 0,
    ping: null,
    queueSize: 0,
  });
});

test('nowplaying: çalan parçanın snapshot döndürür', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const np = ctx.service.nowplaying('g1');
  assert.equal(np.current.encoded, 'enc1');
  assert.equal(np.connected, true);
});

test('handleTrackEnd: finished sıradakine geçer', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const player = ctx.fake.players.get('g1');
  const res = await ctx.service.handleTrackEnd('g1', 'finished', 'enc1');
  assert.equal(res.next.encoded, 'enc2');
  assert.equal(res.queueSize, 2);
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');
  const lastPlay = player.calls.filter(([method]) => method === 'play').pop();
  assert.equal(lastPlay[1].encoded, 'enc2');
});

test('handleTrackEnd: loadFailed loop=track iken bile sıradakine geçer', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await ctx.service.setLoop('g1', 'track');

  const res = await ctx.service.handleTrackEnd('g1', 'loadFailed', 'enc1');
  assert.equal(res.next.encoded, 'enc2');
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');
  assert.ok(ctx.logCalls.warn.length >= 1);
});

test('handleTrackEnd: stopped/replaced/cleanup hiçbir şey yapmaz', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  for (const reason of ['stopped', 'replaced', 'cleanup']) {
    assert.deepEqual(await ctx.service.handleTrackEnd('g1', reason, 'enc1'), { ignored: true });
    assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc1');
  }
  const player = ctx.fake.players.get('g1');
  assert.equal(player.calls.filter(([method]) => method === 'play').length, 1);
});

test('handleTrackEnd: kuyruk bitince nowplaying.clear çağrılır', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const clearBefore = ctx.nowplaying.calls.clear.length;

  const res = await ctx.service.handleTrackEnd('g1', 'finished', 'enc1');
  assert.equal(res.next, null);
  assert.equal(res.queueSize, 0);
  assert.equal(ctx.nowplaying.calls.clear.length, clearBefore + 1);
  assert.equal(ctx.service.getSnapshot('g1').current, null);
});

test('handleTrackEnd: player.play reddederse işleyici reject etmez, snapshot temiz kalır', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  ctx.fake.players.get('g1').failNext('play', new Error('boom'));

  const res = await ctx.service.handleTrackEnd('g1', 'finished', 'enc1');
  assert.deepEqual(res, { next: null, queueSize: 0 });
  const snap = ctx.service.getSnapshot('g1');
  assert.equal(snap.current, null);
  assert.equal(snap.queueSize, 0);
  assert.ok(ctx.logCalls.warn.length >= 1);
});

test('handleException: istisnada sıradaki parçaya geçer, skipped/next/queueSize döner', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const res = await ctx.service.handleException('g1', new Error('decode failed'), 'enc1');
  assert.deepEqual(res, {
    skipped: 1,
    next: { ...makeTrack(2), requesterId: 'user-1' },
    queueSize: 1,
  });
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');
  const player = ctx.fake.players.get('g1');
  assert.equal(player.calls.filter(([method]) => method === 'play').length, 2);
  assert.ok(ctx.logCalls.warn.length >= 1);
});

test('handleException: son parçada kuyruk temizlenir, clear çağrılır; eski trackId yok sayılır', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const clearBefore = ctx.nowplaying.calls.clear.length;

  const stale = await ctx.service.handleException('g1', new Error('old'), 'enc999');
  assert.deepEqual(stale, { ignored: true });
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc1');

  const res = await ctx.service.handleException('g1', new Error('decode failed'), 'enc1');
  assert.deepEqual(res, { skipped: 1, next: null, queueSize: 0 });
  assert.equal(ctx.service.getSnapshot('g1').current, null);
  assert.equal(ctx.nowplaying.calls.clear.length, clearBefore + 1);
});

test('handleStuck: deadlock olmadan sıradakine geçer', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const res = await ctx.service.handleStuck('g1', 'enc1');
  assert.deepEqual(res, {
    skipped: 1,
    next: { ...makeTrack(2), requesterId: 'user-1' },
    queueSize: 1,
  });
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');
});

test('handleClosed: durumu temizler, 24/7 ayarına dokunmaz', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  ctx.settings.update('g1', { stay247: true, stayChannelId: 'voice-1' });
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const player = ctx.fake.players.get('g1');
  const clearBefore = ctx.nowplaying.calls.clear.length;
  assert.deepEqual(await ctx.service.handleClosed('g1'), { ignored: false });

  const snap = ctx.service.getSnapshot('g1');
  assert.equal(snap.connected, false);
  assert.equal(snap.current, null);
  assert.ok(player.calls.some(([method]) => method === 'destroy'));
  assert.equal(ctx.nowplaying.calls.clear.length, clearBefore + 1);
  assert.equal(ctx.settings.get('g1').stay247, true);
  assert.equal(ctx.settings.get('g1').stayChannelId, 'voice-1');
});

test('destroy: abonelikleri bırakır, sonraki olaylar işlenmez', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  ctx.service.destroy();
  ctx.service.destroy(); // ikinci çağrı güvenli olmalı
  ctx.fake.emit('end', { guildId: 'g1', reason: 'finished', trackId: 'enc1' });

  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc1');
  const player = ctx.fake.players.get('g1');
  assert.equal(player.calls.filter(([method]) => method === 'play').length, 1);
  assert.deepEqual(ctx.logCalls.error, []);
});

test('olay koruması: state yokken dört işleyici ignored:true döner', async (t) => {
  const ctx = setup({});
  t.after(ctx.cleanup);
  assert.deepEqual(await ctx.service.handleTrackEnd('gX', 'finished'), { ignored: true });
  assert.deepEqual(await ctx.service.handleException('gX', new Error('x')), { ignored: true });
  assert.deepEqual(await ctx.service.handleStuck('gX'), { ignored: true });
  assert.deepEqual(await ctx.service.handleClosed('gX'), { ignored: true });
});

test('olay koruması: skip sonrası eski trackId ile gecikmeli end yeni parçayı ilerletmez', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await ctx.service.skip('g1');

  assert.deepEqual(await ctx.service.handleTrackEnd('g1', 'finished', 'enc1'), { ignored: true });
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');
  const player = ctx.fake.players.get('g1');
  assert.equal(player.calls.filter(([method]) => method === 'play').length, 2);
});

test('olay koruması: handleStuck sonrası aynı trackId gecikmeli finished tek ilerletme yapar', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await ctx.service.handleStuck('g1', 'enc1');

  assert.deepEqual(await ctx.service.handleTrackEnd('g1', 'finished', 'enc1'), { ignored: true });
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');
  const player = ctx.fake.players.get('g1');
  assert.equal(player.calls.filter(([method]) => method === 'play').length, 2);
});

test('olay koruması: farklı trackId ile finished yok sayılır', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  assert.deepEqual(await ctx.service.handleTrackEnd('g1', 'finished', 'enc999'), { ignored: true });
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc1');
});

test('getStats: bağlı guild, aktif parça ve kuyruk toplamları', async (t) => {
  const g2player = createFakePlayer();
  g2player.failNext('play', new Error('boom'));
  const ctx = setup({
    resolveResult: [
      playlistResult([makeTrack(1), makeTrack(2), makeTrack(3), makeTrack(4)]),
      searchResult(makeTrack(9)),
    ],
    createPlayer: (guildId) => (guildId === 'g2' ? g2player : undefined),
  });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'mix' });
  await assert.rejects(
    () =>
      ctx.service.play({
        guild: G2,
        member: makeMember('voice-2'),
        textChannelId: 'tc-2',
        query: 'solo',
      }),
    UserError,
  );

  assert.deepEqual(ctx.service.getStats(), {
    connectedGuilds: 2,
    activeTracks: 1,
    queuedTracks: 3,
  });
  assert.equal(ctx.service.getSnapshot('g2').connected, true);
  assert.equal(ctx.service.getSnapshot('g2').current, null);
});

test('guild izolasyonu: handleTrackEnd yalnız hedef guild ilerletir', async (t) => {
  const ctx = setup({
    resolveResult: [
      playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]),
      playlistResult([makeTrack(4), makeTrack(5), makeTrack(6)]),
    ],
  });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  await ctx.service.play({
    guild: G2,
    member: makeMember('voice-2'),
    textChannelId: 'tc-2',
    query: 'b',
  });

  const g2player = ctx.fake.players.get('g2');
  const callsBefore = g2player.calls.length;

  const res = await ctx.service.handleTrackEnd('g1', 'finished', 'enc1');
  assert.equal(res.next.encoded, 'enc2');

  const s1 = ctx.service.getSnapshot('g1');
  assert.equal(s1.current.encoded, 'enc2');

  const s2 = ctx.service.getSnapshot('g2');
  assert.equal(s2.current.encoded, 'enc4');
  assert.deepEqual(
    s2.upcoming.map((track) => track.encoded),
    ['enc5', 'enc6'],
  );
  assert.equal(s2.loop, 'off');
  assert.equal(g2player.calls.length, callsBefore);
});

test('progress: play sonrası NOWPLAYING_UPDATE_MS (10_000) timer planlanır', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  assert.equal(ctx.timers.timers.length, 1);
  assert.equal(ctx.timers.timers[0].ms, 10_000);
  assert.equal(ctx.timers.timers[0].cleared, false);
});

test('progress: nowplayingUpdateMs bağımlılığı timer süresini belirler', async (t) => {
  const ctx = setup({
    resolveResult: searchResult(makeTrack(1)),
    nowplayingUpdateMs: 2_500,
  });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  assert.equal(ctx.timers.timers.length, 1);
  assert.equal(ctx.timers.timers[0].ms, 2_500);
});

test('progress: timer tick nowplaying.refresh çağırır ve yeni timer planlar', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  const refreshBefore = ctx.nowplaying.calls.refresh.length;
  const timer = ctx.timers.timers[0];
  await timer.fn();

  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 1);
  const refreshCall = ctx.nowplaying.calls.refresh.at(-1);
  assert.equal(refreshCall.guildId, 'g1');
  assert.equal(refreshCall.track.encoded, 'enc1');
  assert.equal(refreshCall.snapshot.current.encoded, 'enc1');

  assert.equal(ctx.timers.timers.length, 2);
  assert.equal(ctx.timers.timers[1].ms, 10_000);
  assert.equal(ctx.timers.timers[1].cleared, false);
});

test('progress: bayat timer tick yeni parça için işlem yapmaz, çift timer kurmaz', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const staleTimer = ctx.timers.timers[0];

  // Skip enc2'yi başlatır: eski timer iptal edilir, yeni parça için yeni timer kurulur.
  await ctx.service.skip('g1');
  assert.equal(staleTimer.cleared, true);
  assert.equal(ctx.timers.timers.length, 2);
  assert.equal(ctx.service.getSnapshot('g1').current.encoded, 'enc2');

  const refreshBefore = ctx.nowplaying.calls.refresh.length;
  await staleTimer.fn();
  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore);
  assert.equal(ctx.timers.timers.length, 2);
});

test('progress: pause timerı iptal eder, resume yeni timer planlar', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  assert.equal(ctx.timers.timers.length, 1);

  await ctx.service.pause('g1');
  assert.equal(ctx.timers.timers[0].cleared, true);
  assert.equal(ctx.timers.timers.length, 1);

  await ctx.service.resume('g1');
  assert.equal(ctx.timers.timers.length, 2);
  assert.equal(ctx.timers.timers[1].cleared, false);
  assert.equal(ctx.timers.timers[1].ms, 10_000);
});

test('progress: canlı yayında (isStream veya duration<=0) timer planlanmaz', async (t) => {
  for (const overrides of [{ isStream: true, isSeekable: false, duration: 0 }, { duration: 0 }]) {
    const ctx = setup({ resolveResult: searchResult(makeTrack(1, overrides)) });
    t.after(ctx.cleanup);
    await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

    assert.equal(ctx.timers.timers.length, 0, JSON.stringify(overrides));
    // Kart yine gösterilir ama periyodik yenileme yapılmaz.
    assert.equal(ctx.nowplaying.calls.show.length, 1);
    assert.equal(ctx.nowplaying.calls.refresh.length, 0);
  }
});

test('progress: stop timerı temizler', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  assert.equal(ctx.timers.timers.length, 1);

  await ctx.service.stop('g1');
  assert.equal(ctx.timers.timers[0].cleared, true);
  assert.equal(ctx.service.getSnapshot('g1').current, null);
});

test('progress: skip kuyruğu bitirince timer temizlenir', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  await ctx.service.skip('g1', 5);
  assert.equal(ctx.timers.timers[0].cleared, true);
  assert.equal(ctx.service.getSnapshot('g1').current, null);
});

test('progress: handleTrackEnd kuyruğu bitirince timer temizlenir', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });

  await ctx.service.handleTrackEnd('g1', 'finished', 'enc1');
  assert.equal(ctx.timers.timers[0].cleared, true);
  assert.equal(ctx.service.getSnapshot('g1').current, null);
});

test('progress: destroy tüm progress timerları temizler', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  assert.equal(ctx.timers.timers.length, 1);

  ctx.service.destroy();
  assert.equal(ctx.timers.timers[0].cleared, true);
});

test('progress: kanal silinince timer temizlenir', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  assert.equal(ctx.timers.timers.length, 1);

  assert.deepEqual(ctx.service.handleChannelDeleted('voice-1', 'g1'), { cleaned: true });
  assert.equal(ctx.timers.timers[0].cleared, true);
});

test('progress: seek refresh tetikler ve timer yeniden planlanır', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const refreshBefore = ctx.nowplaying.calls.refresh.length;

  assert.deepEqual(await ctx.service.seek('g1', 500), { position: 500 });

  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 1);
  assert.equal(ctx.timers.timers.length, 2);
  assert.equal(ctx.timers.timers[0].cleared, true);
  assert.equal(ctx.timers.timers[1].cleared, false);
});

test('progress: remove ve clear refresh tetikler', async (t) => {
  const ctx = setup({ resolveResult: playlistResult([makeTrack(1), makeTrack(2), makeTrack(3)]) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const refreshBefore = ctx.nowplaying.calls.refresh.length;

  const removed = await ctx.service.remove('g1', 1);
  assert.equal(removed.removed.encoded, 'enc2');
  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 1);
  assert.equal(ctx.nowplaying.calls.refresh.at(-1).snapshot.queueSize, 2);

  await ctx.service.clear('g1');
  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 2);
  assert.equal(ctx.nowplaying.calls.refresh.at(-1).snapshot.queueSize, 1);
});

test('progress: çalan şarkı varken kuyruğa ekleme kartı yeniler', async (t) => {
  const ctx = setup({
    resolveResult: [searchResult(makeTrack(1)), searchResult(makeTrack(2))],
  });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const refreshBefore = ctx.nowplaying.calls.refresh.length;

  const res = await ctx.service.play({
    guild: G1,
    member: MEMBER,
    textChannelId: 'tc-1',
    query: 'b',
  });
  assert.equal(res.startedTrack, null);
  assert.equal(res.added, 1);

  assert.equal(ctx.nowplaying.calls.refresh.length, refreshBefore + 1);
  const refreshCall = ctx.nowplaying.calls.refresh.at(-1);
  assert.equal(refreshCall.track.encoded, 'enc1');
  assert.equal(refreshCall.snapshot.queueSize, 2);
});

test('getSnapshot: position current.duration ile clamp edilir, stream hariç', async (t) => {
  const ctx = setup({ resolveResult: searchResult(makeTrack(1)) });
  t.after(ctx.cleanup);
  await ctx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const player = ctx.fake.players.get('g1');

  player.position = 800;
  assert.equal(ctx.service.getSnapshot('g1').position, 800);
  player.position = 5_000;
  assert.equal(ctx.service.getSnapshot('g1').position, 1_000);
  player.position = -5;
  assert.equal(ctx.service.getSnapshot('g1').position, 0);

  const streamCtx = setup({
    resolveResult: searchResult(makeTrack(1, { isStream: true, isSeekable: false, duration: 0 })),
  });
  t.after(streamCtx.cleanup);
  await streamCtx.service.play({ guild: G1, member: MEMBER, textChannelId: 'tc-1', query: 'a' });
  const streamPlayer = streamCtx.fake.players.get('g1');
  streamPlayer.position = 99_000;
  assert.equal(streamCtx.service.getSnapshot('g1').position, 99_000);
});
