import test from 'node:test';
import assert from 'node:assert/strict';
import { ApplicationCommandOptionType, InteractionContextType, MessageFlags } from 'discord.js';
import { loadCommands, buildCommandPayloads } from '../src/handlers/commandHandler.js';
import { createInteractionHandler } from '../src/handlers/interactionRouter.js';
import { LIMITS } from '../src/config/constants.js';
import { QueueEmptyError, ValidationError } from '../src/core/errors.js';
import { FILTER_NAMES } from '../src/services/filterService.js';
import { COLORS } from '../src/ui/embeds.js';
import { text } from '../src/ui/text.js';
import { formatDuration } from '../src/utils/format.js';
import { makeInteraction } from './helpers/fakeInteraction.js';

const COMMAND_NAMES = [
  'play',
  'pause',
  'resume',
  'skip',
  'stop',
  'seek',
  'volume',
  'loop',
  'shuffle',
  'remove',
  'clear',
  'nowplaying',
  'queue',
  'filter',
  'quality',
];

const EXTRA_COMMAND_NAMES = ['playlist', '247', 'dj', 'settings'];

const ALL_COMMAND_NAMES = [...COMMAND_NAMES, ...EXTRA_COMMAND_NAMES];

const DJ_COMMANDS = new Set([
  'pause',
  'resume',
  'skip',
  'stop',
  'seek',
  'volume',
  'loop',
  'shuffle',
  'remove',
  'clear',
  'filter',
]);

const DEFER_COMMANDS = new Set([
  'play',
  'skip',
  'stop',
  'seek',
  'nowplaying',
  'quality',
  'playlist',
]);

const EPHEMERAL_COMMANDS = new Set(['247', 'dj', 'settings', 'nowplaying']);

const MUSIC_METHODS = [
  'play',
  'pause',
  'resume',
  'skip',
  'stop',
  'seek',
  'setVolume',
  'setLoop',
  'shuffle',
  'remove',
  'clear',
  'setFilter',
  'nowplaying',
];

let cachedCommands = null;

async function getCommands() {
  if (!cachedCommands) {
    cachedCommands = await loadCommands('src/commands/music');
  }
  return cachedCommands;
}

function createCtx({ results = {}, errors = {}, snapshot, settings, lavalinkStatus } = {}) {
  const calls = {};
  const music = {};
  for (const name of MUSIC_METHODS) {
    calls[name] = [];
    music[name] = async (...args) => {
      calls[name].push(args);
      if (errors[name]) {
        throw errors[name];
      }
      return Object.hasOwn(results, name) ? results[name] : undefined;
    };
  }
  music.getSnapshot = () =>
    snapshot ?? {
      connected: false,
      voiceChannelId: null,
      textChannelId: null,
      current: null,
      upcoming: [],
      loop: 'off',
      volume: LIMITS.VOLUME_DEFAULT,
      filter: 'off',
      paused: false,
      position: 0,
      ping: null,
      queueSize: 0,
    };
  const settingsCalls = [];
  const lavalinkCalls = [];
  const ctx = {
    config: {},
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    text,
    music,
    settings: {
      get(guildId) {
        settingsCalls.push(guildId);
        return settings ?? { djRoleId: null, maxBitrate: false };
      },
    },
    lavalink: {
      getStatus() {
        lavalinkCalls.push(0);
        if (typeof lavalinkStatus === 'function') {
          return lavalinkStatus();
        }
        if (lavalinkStatus instanceof Error) {
          throw lavalinkStatus;
        }
        return lavalinkStatus ?? { ready: true, nodes: [] };
      },
    },
    commands: new Map(),
  };
  return { ctx, calls, settingsCalls, lavalinkCalls };
}

async function invoke(name, { options = {}, ctx, member, guild, channel, deferred } = {}) {
  const commands = await getCommands();
  const command = commands.get(name);
  const f = makeInteraction({
    type: 'command',
    commandName: name,
    options,
    member,
    guild,
    channel,
    deferred,
  });
  await command.execute(f.interaction, ctx);
  const response = f.replies[0] ?? f.edits[0] ?? f.followUps[0] ?? null;
  const count = f.replies.length + f.edits.length + f.followUps.length;
  return {
    command,
    interaction: f.interaction,
    replies: f.replies,
    edits: f.edits,
    followUps: f.followUps,
    response,
    count,
  };
}

function fieldsByName(json) {
  return new Map((json.fields ?? []).map((field) => [field.name, field.value]));
}

async function payloadByName(name) {
  const commands = await getCommands();
  return buildCommandPayloads(commands).find((payload) => payload.name === name);
}

function optionMap(payload) {
  return new Map((payload.options ?? []).map((option) => [option.name, option]));
}

function makeSnapshot(overrides = {}) {
  return {
    connected: true,
    voiceChannelId: 'v1',
    textChannelId: 'c1',
    current: null,
    upcoming: [],
    loop: 'off',
    volume: LIMITS.VOLUME_DEFAULT,
    filter: 'off',
    paused: false,
    position: 0,
    ping: 25,
    queueSize: 0,
    ...overrides,
  };
}

test('loadCommands 19 müzik komutunu yükler, isimler benzersiz ve category music', async () => {
  const commands = await getCommands();
  assert.equal(commands.size, 19);
  assert.deepEqual([...commands.keys()].sort(), [...ALL_COMMAND_NAMES].sort());
  for (const command of commands.values()) {
    assert.equal(command.category, 'music');
    assert.equal(typeof command.execute, 'function');
  }
  const payloads = buildCommandPayloads(commands);
  assert.equal(payloads.length, 19);
  for (const payload of payloads) {
    assert.deepEqual(payload.contexts, [InteractionContextType.Guild]);
    assert.equal(payload.description, text.commands[payload.name]);
    assert.ok(payload.description.length > 0);
  }
});

test('dj, defer ve ephemeral bayrakları tabloyla aynı', async () => {
  const commands = await getCommands();
  for (const name of ALL_COMMAND_NAMES) {
    const command = commands.get(name);
    assert.equal(Boolean(command.dj), DJ_COMMANDS.has(name), `${name} dj bayrağı`);
    assert.equal(Boolean(command.defer), DEFER_COMMANDS.has(name), `${name} defer bayrağı`);
    assert.equal(
      Boolean(command.ephemeral),
      EPHEMERAL_COMMANDS.has(name),
      `${name} ephemeral bayrağı`,
    );
  }
});

test('play metadata: query string required min_length 1, next boolean opsiyonel', async () => {
  const payload = await payloadByName('play');
  const options = optionMap(payload);
  assert.equal(options.size, 2);
  const query = options.get('query');
  assert.equal(query.type, ApplicationCommandOptionType.String);
  assert.equal(query.required, true);
  assert.equal(query.min_length, 1);
  assert.equal(query.description, text.commands.options.query);
  const next = options.get('next');
  assert.equal(next.type, ApplicationCommandOptionType.Boolean);
  assert.ok(!next.required);
  assert.equal(next.description, text.commands.options.next);
});

test('skip metadata: amount integer opsiyonel 1-50', async () => {
  const payload = await payloadByName('skip');
  const options = optionMap(payload);
  assert.equal(options.size, 1);
  const amount = options.get('amount');
  assert.equal(amount.type, ApplicationCommandOptionType.Integer);
  assert.ok(!amount.required);
  assert.equal(amount.min_value, 1);
  assert.equal(amount.max_value, LIMITS.SKIP_MAX);
  assert.equal(amount.max_value, 50);
  assert.equal(amount.description, text.commands.options.amount);
});

test('seek metadata: time string required', async () => {
  const payload = await payloadByName('seek');
  const options = optionMap(payload);
  assert.equal(options.size, 1);
  const time = options.get('time');
  assert.equal(time.type, ApplicationCommandOptionType.String);
  assert.equal(time.required, true);
  assert.equal(time.description, text.commands.options.time);
});

test('volume metadata: level integer required 0-150', async () => {
  const payload = await payloadByName('volume');
  const options = optionMap(payload);
  assert.equal(options.size, 1);
  const level = options.get('level');
  assert.equal(level.type, ApplicationCommandOptionType.Integer);
  assert.equal(level.required, true);
  assert.equal(level.min_value, 0);
  assert.equal(level.max_value, 150);
  assert.equal(level.min_value, LIMITS.VOLUME_MIN);
  assert.equal(level.max_value, LIMITS.VOLUME_MAX);
  assert.equal(level.description, text.commands.options.level);
});

test('loop metadata: mode string required, choices off/track/queue', async () => {
  const payload = await payloadByName('loop');
  const options = optionMap(payload);
  assert.equal(options.size, 1);
  const mode = options.get('mode');
  assert.equal(mode.type, ApplicationCommandOptionType.String);
  assert.equal(mode.required, true);
  assert.equal(mode.description, text.commands.options.mode);
  assert.deepEqual(
    mode.choices.map((choice) => ({ name: choice.name, value: choice.value })),
    [
      { name: text.commands.choices.loop.off, value: 'off' },
      { name: text.commands.choices.loop.track, value: 'track' },
      { name: text.commands.choices.loop.queue, value: 'queue' },
    ],
  );
});

test('remove metadata: position integer required min 1, autocomplete açık', async () => {
  const payload = await payloadByName('remove');
  const options = optionMap(payload);
  assert.equal(options.size, 1);
  const position = options.get('position');
  assert.equal(position.type, ApplicationCommandOptionType.Integer);
  assert.equal(position.required, true);
  assert.equal(position.min_value, 1);
  assert.equal(position.description, text.commands.options.position);
  assert.equal(position.autocomplete, true);
});

test('remove autocomplete: upcoming listesinden 1 tabanlı seçenekler döner', async () => {
  const commands = await getCommands();
  const command = commands.get('remove');
  const upcoming = [
    { title: 'Ankara', author: 'Moral', duration: 1000 },
    { title: 'Berliner', author: 'Kraft', duration: 1000 },
    { title: 'Çankaya', author: 'Anka', duration: 1000 },
  ];
  const { ctx } = createCtx({ snapshot: makeSnapshot({ upcoming }) });
  const f = makeInteraction({
    type: 'autocomplete',
    commandName: 'remove',
    options: {
      getFocused: () => ({ name: 'position', value: '', focused: true }),
    },
  });
  await command.autocomplete(f.interaction, ctx);
  assert.equal(f.autocomplete.length, 1);
  assert.deepEqual(f.autocomplete[0], [
    { name: '1. Ankara — Moral', value: '1' },
    { name: '2. Berliner — Kraft', value: '2' },
    { name: '3. Çankaya — Anka', value: '3' },
  ]);
});

test('remove autocomplete: odak değerine göre başlık/yazar filtreler, en fazla 25, boş kuyrukta boş dizi', async () => {
  const commands = await getCommands();
  const command = commands.get('remove');
  const { ctx: emptyCtx } = createCtx({ snapshot: makeSnapshot({ upcoming: [] }) });
  const empty = makeInteraction({
    type: 'autocomplete',
    commandName: 'remove',
    options: { getFocused: () => ({ name: 'position', value: 'ank', focused: true }) },
  });
  await command.autocomplete(empty.interaction, emptyCtx);
  assert.deepEqual(empty.autocomplete[0], []);

  const upcoming = Array.from({ length: 30 }, (_, i) => ({
    title: `Şarkı ${i}`,
    author: i % 2 === 0 ? 'Alpha' : 'Beta',
    duration: 1000,
  }));
  const { ctx } = createCtx({ snapshot: makeSnapshot({ upcoming }) });

  const authorFocus = makeInteraction({
    type: 'autocomplete',
    commandName: 'remove',
    options: { getFocused: () => ({ name: 'position', value: 'alpha', focused: true }) },
  });
  await command.autocomplete(authorFocus.interaction, ctx);
  const authorOptions = authorFocus.autocomplete[0];
  assert.equal(authorOptions.length, 15);
  assert.equal(
    authorOptions.every((option) => option.name.includes('Alpha')),
    true,
  );
  assert.deepEqual(authorOptions[0], { name: '1. Şarkı 0 — Alpha', value: '1' });

  const titleFocus = makeInteraction({
    type: 'autocomplete',
    commandName: 'remove',
    options: { getFocused: () => ({ name: 'position', value: 'şarkı 5', focused: true }) },
  });
  await command.autocomplete(titleFocus.interaction, ctx);
  assert.deepEqual(titleFocus.autocomplete[0], [{ name: '6. Şarkı 5 — Beta', value: '6' }]);

  const capFocus = makeInteraction({
    type: 'autocomplete',
    commandName: 'remove',
    options: { getFocused: () => ({ name: 'position', value: 'şarkı', focused: true }) },
  });
  await command.autocomplete(capFocus.interaction, ctx);
  assert.equal(capFocus.autocomplete[0].length, 25);
  assert.deepEqual(capFocus.autocomplete[0][24].value, '25');

  const long = [{ title: 'X'.repeat(110), author: 'A0', duration: 1000 }];
  const { ctx: longCtx } = createCtx({ snapshot: makeSnapshot({ upcoming: long }) });
  const longFocus = makeInteraction({
    type: 'autocomplete',
    commandName: 'remove',
    options: { getFocused: () => ({ name: 'position', value: '', focused: true }) },
  });
  await command.autocomplete(longFocus.interaction, longCtx);
  assert.equal(longFocus.autocomplete[0][0].name.length, 100);
  assert.deepEqual(longFocus.autocomplete[0][0].value, '1');
});

test('queue metadata: page integer opsiyonel min 1', async () => {
  const payload = await payloadByName('queue');
  const options = optionMap(payload);
  assert.equal(options.size, 1);
  const page = options.get('page');
  assert.equal(page.type, ApplicationCommandOptionType.Integer);
  assert.ok(!page.required);
  assert.equal(page.min_value, 1);
  assert.equal(page.description, text.commands.options.page);
});

test('filter metadata: preset string required, choices FILTER_NAMES; geçersiz preset yok', async () => {
  const payload = await payloadByName('filter');
  const options = optionMap(payload);
  assert.equal(options.size, 1);
  const preset = options.get('preset');
  assert.equal(preset.type, ApplicationCommandOptionType.String);
  assert.equal(preset.required, true);
  assert.equal(preset.description, text.commands.options.preset);
  assert.equal(preset.choices.length, FILTER_NAMES.length);
  assert.deepEqual(
    preset.choices.map((choice) => choice.value),
    [...FILTER_NAMES],
  );
  assert.ok(!preset.choices.some((choice) => choice.value === 'bogus'));
  assert.ok(!preset.choices.some((choice) => choice.value === 'invalid'));
});

test('seçeneksiz komutlar options taşımaz', async () => {
  for (const name of ['pause', 'resume', 'stop', 'shuffle', 'clear', 'nowplaying', 'quality']) {
    const payload = await payloadByName(name);
    assert.equal((payload.options ?? []).length, 0, `${name} seçeneksiz olmalı`);
  }
});

test('play: doğru argümanlarla music.play çağırır, başlayan parça embedi döner', async () => {
  const startedTrack = { title: 'Yeni Şarkı', author: 'Sanatçı', duration: 60000, isStream: false };
  const { ctx, calls } = createCtx({
    results: {
      play: { added: 1, skipped: 0, startedTrack, current: startedTrack, queueSize: 1 },
    },
  });
  const member = { id: 'member-1' };
  const { response, count, interaction } = await invoke('play', {
    options: { query: 'yeni sarki' },
    ctx,
    member,
    guild: { id: 'guild-1' },
    channel: { id: 'text-chan-9' },
  });
  assert.equal(calls.play.length, 1);
  const args = calls.play[0][0];
  assert.equal(args.guild, interaction.guild);
  assert.equal(args.member, interaction.member);
  assert.equal(args.textChannelId, 'text-chan-9');
  assert.equal(args.query, 'yeni sarki');
  assert.equal(args.next, false);
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.music.playStarted);
  assert.ok(json.description.includes('Yeni Şarkı'));
  assert.ok(json.description.includes('Sanatçı'));
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.music.queue), '1');
  assert.equal(json.color, COLORS.success);
});

test('play: next seçeneği servise geçirilir', async () => {
  const startedTrack = { title: 'Sıradaki Şarkı', author: 'Sanatçı', duration: 60000 };
  const { ctx, calls } = createCtx({
    results: {
      play: {
        added: 1,
        skipped: 0,
        startedTrack,
        current: startedTrack,
        queueSize: 1,
        position: 1,
      },
    },
  });
  await invoke('play', { options: { query: 'x', next: true }, ctx });
  assert.equal(calls.play.length, 1);
  assert.equal(calls.play[0][0].next, true);
});

test('play: çalan varken yeni parçalar kuyruğa eklenir embedi döner', async () => {
  const { ctx, calls } = createCtx({
    results: {
      play: {
        added: 2,
        skipped: 0,
        startedTrack: null,
        current: { title: 'Calan', author: 'X' },
        queueSize: 3,
      },
    },
  });
  const { response, count } = await invoke('play', { options: { query: 'x' }, ctx });
  assert.equal(calls.play.length, 1);
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.music.playQueued);
  assert.equal(json.description, text.music.playQueuedCount(2));
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.music.queue), '3');
  assert.ok(fields.get(text.music.nowPlayingTitle).includes('Calan'));
  assert.equal(json.color, COLORS.success);
});

test('play: kuyruğa eklenen parçanın adı, yazarı, linki, süresi, sırası ve kapağı görünür', async () => {
  const addedTrack = {
    title: 'Doğru Eşleşen Şarkı',
    author: 'Sanatçı',
    uri: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    duration: 212000,
    isStream: false,
    thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
  };
  const { ctx } = createCtx({
    results: {
      play: {
        added: 1,
        skipped: 0,
        startedTrack: null,
        addedTracks: [addedTrack],
        current: { title: 'Çalan Şarkı', author: 'Başka', uri: 'https://example.com/calan' },
        queueSize: 2,
      },
    },
  });
  const { response } = await invoke('play', { options: { query: 'dogru eslesen' }, ctx });
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.music.playQueued);
  assert.ok(
    json.description.includes(
      '**[Doğru Eşleşen Şarkı](https://www.youtube.com/watch?v=dQw4w9WgXcQ)**',
    ),
  );
  assert.ok(json.description.includes('🎤 Sanatçı'));
  assert.equal(json.thumbnail.url, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.music.duration), '3:32');
  assert.equal(fields.get(text.music.position), '#2');
  assert.equal(fields.get(text.music.queue), '2');
  assert.ok(fields.get(text.music.nowPlayingTitle).includes('Çalan Şarkı'));
  assert.equal(json.color, COLORS.success);
});

test('play: position alanı embedde #1 olarak görünür', async () => {
  const addedTrack = {
    title: 'Sıradaki Parça',
    author: 'Sanatçı',
    uri: 'https://example.com/siradaki',
    duration: 60000,
    isStream: false,
  };
  const { ctx } = createCtx({
    results: {
      play: {
        added: 1,
        skipped: 0,
        startedTrack: null,
        addedTracks: [addedTrack],
        current: { title: 'Çalan Şarkı', author: 'Başka' },
        queueSize: 5,
        position: 1,
      },
    },
  });
  const { response } = await invoke('play', { options: { query: 'x' }, ctx });
  const json = response.embeds[0].toJSON();
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.music.position), '#1');
  assert.equal(fields.get(text.music.queue), '5');
});

test('play: kuyruk sınırı uyarısı ve eklenemeyen durum bilgisi gösterilir', async () => {
  const { ctx } = createCtx({
    results: {
      play: {
        added: 1,
        skipped: 4,
        startedTrack: null,
        current: { title: 'Calan', author: 'X' },
        queueSize: LIMITS.QUEUE_MAX,
      },
    },
  });
  const { response } = await invoke('play', { options: { query: 'x' }, ctx });
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.music.playQueued);
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.common.info), text.music.playSkipped(4));
  assert.equal(json.color, COLORS.warning);

  const emptyCtx = createCtx({
    results: {
      play: { added: 0, skipped: 5, startedTrack: null, current: null, queueSize: 0 },
    },
  });
  const second = await invoke('play', { options: { query: 'x' }, ctx: emptyCtx.ctx });
  const emptyJson = second.response.embeds[0].toJSON();
  assert.equal(emptyJson.title, undefined);
  assert.equal(emptyJson.description, text.music.playNothingAdded);
  const emptyFields = fieldsByName(emptyJson);
  assert.equal(emptyFields.get(text.common.info), text.music.playSkipped(5));
  assert.equal(emptyJson.color, COLORS.warning);
});

test('play: başlayan parça + sınır uyarısı birlikte gösterilir', async () => {
  const startedTrack = { title: 'Ilk', author: 'A' };
  const { ctx } = createCtx({
    results: { play: { added: 1, skipped: 2, startedTrack, current: startedTrack, queueSize: 1 } },
  });
  const { response } = await invoke('play', { options: { query: 'x' }, ctx });
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.music.playStarted);
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.common.info), text.music.playSkipped(2));
  assert.equal(json.color, COLORS.warning);
});

test('play: servis hatası yutulmaz', async () => {
  const error = new ValidationError(text.errors.invalidUrl);
  const { ctx, calls } = createCtx({ errors: { play: error } });
  await assert.rejects(
    invoke('play', { options: { query: 'ftp://x' }, ctx }),
    (err) => err === error,
  );
  assert.equal(calls.play.length, 1);
});

test('pause: guildId ile çağırır; değişti/değişmedi metinleri', async () => {
  const changed = createCtx({ results: { pause: { changed: true, paused: true } } });
  const first = await invoke('pause', { ctx: changed.ctx });
  assert.deepEqual(changed.calls.pause, [['guild-1']]);
  assert.equal(first.count, 1);
  let json = first.response.embeds[0].toJSON();
  assert.equal(json.description, text.music.pauseChanged);
  assert.equal(json.color, COLORS.success);

  const unchanged = createCtx({ results: { pause: { changed: false, paused: true } } });
  const second = await invoke('pause', { ctx: unchanged.ctx });
  json = second.response.embeds[0].toJSON();
  assert.equal(json.description, text.music.pauseAlready);
  assert.equal(json.color, COLORS.info);
});

test('resume: guildId ile çağırır; değişti/değişmedi metinleri', async () => {
  const changed = createCtx({ results: { resume: { changed: true, paused: false } } });
  const first = await invoke('resume', { ctx: changed.ctx });
  assert.deepEqual(changed.calls.resume, [['guild-1']]);
  assert.equal(first.count, 1);
  let json = first.response.embeds[0].toJSON();
  assert.equal(json.description, text.music.resumeChanged);
  assert.equal(json.color, COLORS.success);

  const unchanged = createCtx({ results: { resume: { changed: false, paused: false } } });
  const second = await invoke('resume', { ctx: unchanged.ctx });
  json = second.response.embeds[0].toJSON();
  assert.equal(json.description, text.music.resumeAlready);
  assert.equal(json.color, COLORS.info);
});

test('stop: guildId ile çağırır ve durduruldu embedi döner', async () => {
  const { ctx, calls } = createCtx({ results: { stop: { stopped: true } } });
  const { response, count } = await invoke('stop', { ctx });
  assert.deepEqual(calls.stop, [['guild-1']]);
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.music.stopped);
  assert.equal(json.color, COLORS.success);
});

test('skip: varsayılan 1, verilen 5; yeni parça ve kuyruk bitti metinleri', async () => {
  const firstCtx = createCtx({
    results: { skip: { skipped: 1, next: { title: 'Siradaki', author: 'Y' }, queueSize: 2 } },
  });
  const first = await invoke('skip', { ctx: firstCtx.ctx });
  assert.deepEqual(firstCtx.calls.skip, [['guild-1', 1]]);
  assert.equal(first.count, 1);
  let json = first.response.embeds[0].toJSON();
  assert.equal(json.description, text.music.skipNext('Siradaki — Y'));
  assert.equal(json.color, COLORS.success);

  const secondCtx = createCtx({
    results: { skip: { skipped: 5, next: null, queueSize: 0 } },
  });
  const second = await invoke('skip', { options: { amount: 5 }, ctx: secondCtx.ctx });
  assert.deepEqual(secondCtx.calls.skip, [['guild-1', 5]]);
  assert.equal(second.count, 1);
  json = second.response.embeds[0].toJSON();
  assert.equal(json.description, text.music.skipEmpty);
  assert.equal(json.color, COLORS.info);
});

test('skip: servis hatası yutulmaz', async () => {
  const error = new QueueEmptyError(text.errors.nothingPlaying);
  const { ctx } = createCtx({ errors: { skip: error } });
  await assert.rejects(invoke('skip', { ctx }), (err) => err === error);
});

test('seek: 1:30 → 90000 ms; geçersiz süre ValidationError, servis çağrılmaz', async () => {
  const ok = createCtx({ results: { seek: { position: 90000 } } });
  const result = await invoke('seek', { options: { time: '1:30' }, ctx: ok.ctx });
  assert.deepEqual(ok.calls.seek, [['guild-1', 90000]]);
  assert.equal(result.count, 1);
  const json = result.response.embeds[0].toJSON();
  assert.equal(json.description, text.music.seekDone('1:30'));
  assert.equal(json.color, COLORS.success);

  for (const bad of ['abc', '1:99']) {
    const invalid = createCtx({ results: { seek: { position: 0 } } });
    await assert.rejects(invoke('seek', { options: { time: bad }, ctx: invalid.ctx }), (err) => {
      assert.ok(err instanceof ValidationError);
      assert.equal(err.message, text.errors.invalidDuration);
      return true;
    });
    assert.equal(invalid.calls.seek.length, 0);
  }
});

test('seek: göreli +30 / -15 / +1:00 mevcut konuma göre çözülür, negatif 0 a clamp edilir', async () => {
  assert.equal(text.commands.options.time.includes('+30'), true);

  const plusCtx = createCtx({
    snapshot: makeSnapshot({ position: 60000 }),
    results: { seek: { position: 90000 } },
  });
  const plus = await invoke('seek', { options: { time: '+30' }, ctx: plusCtx.ctx });
  assert.deepEqual(plusCtx.calls.seek, [['guild-1', 90000]]);
  assert.equal(plus.response.embeds[0].toJSON().description, text.music.seekDone('1:30'));

  const colonCtx = createCtx({
    snapshot: makeSnapshot({ position: 5000 }),
    results: { seek: { position: 65000 } },
  });
  const colon = await invoke('seek', { options: { time: '+1:00' }, ctx: colonCtx.ctx });
  assert.deepEqual(colonCtx.calls.seek, [['guild-1', 65000]]);
  assert.equal(colon.response.embeds[0].toJSON().description, text.music.seekDone('1:05'));

  const minusCtx = createCtx({
    snapshot: makeSnapshot({ position: 10000 }),
    results: { seek: { position: 0 } },
  });
  const minus = await invoke('seek', { options: { time: '-15' }, ctx: minusCtx.ctx });
  assert.deepEqual(minusCtx.calls.seek, [['guild-1', 0]]);
  assert.equal(minus.response.embeds[0].toJSON().description, text.music.seekDone('0:00'));

  for (const bad of ['+', '-abc', '-1:99']) {
    const invalid = createCtx({ snapshot: makeSnapshot({ position: 30000 }) });
    await assert.rejects(invoke('seek', { options: { time: bad }, ctx: invalid.ctx }), (err) => {
      assert.ok(err instanceof ValidationError);
      assert.equal(err.message, text.errors.invalidDuration);
      return true;
    });
    assert.equal(invalid.calls.seek.length, 0);
  }
});

test('volume: 0/80/150 geçer; servis hatası yüzeye çıkar', async () => {
  for (const level of [0, 80, 150]) {
    const { ctx, calls } = createCtx({ results: { setVolume: { volume: level } } });
    const { response, count } = await invoke('volume', { options: { level }, ctx });
    assert.deepEqual(calls.setVolume, [['guild-1', level]]);
    assert.equal(count, 1);
    const json = response.embeds[0].toJSON();
    assert.equal(json.description, text.music.volumeSet(level));
    assert.equal(json.color, COLORS.success);
  }

  const error = new ValidationError(text.errors.invalidVolume);
  const failed = createCtx({ errors: { setVolume: error } });
  await assert.rejects(
    invoke('volume', { options: { level: 200 }, ctx: failed.ctx }),
    (err) => err === error,
  );
  assert.equal(failed.calls.setVolume.length, 1);
});

test('loop: off/track/queue modlarıyla çağırır, yanıt Türkçe etiketli', async () => {
  assert.equal(text.music.loopLabels.off, 'Kapalı');
  assert.equal(text.music.loopLabels.track, 'Parça');
  assert.equal(text.music.loopLabels.queue, 'Kuyruk');
  for (const mode of ['off', 'track', 'queue']) {
    const { ctx, calls } = createCtx({ results: { setLoop: { loop: mode } } });
    const { response, count } = await invoke('loop', { options: { mode }, ctx });
    assert.deepEqual(calls.setLoop, [['guild-1', mode]]);
    assert.equal(count, 1);
    const json = response.embeds[0].toJSON();
    assert.equal(json.description, text.music.loopSet(text.music.loopLabels[mode]));
    assert.equal(json.color, COLORS.success);
  }
});

test('shuffle: guildId ile çağırır, count metni döner', async () => {
  const { ctx, calls } = createCtx({ results: { shuffle: { count: 3 } } });
  const { response, count } = await invoke('shuffle', { ctx });
  assert.deepEqual(calls.shuffle, [['guild-1']]);
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.music.shuffleDone(3));
  assert.equal(json.color, COLORS.success);
});

test('remove: pozisyonla çağırır, çıkarılan parça metni döner; hata yutulmaz', async () => {
  const { ctx, calls } = createCtx({
    results: { remove: { removed: { title: 'Giden', author: 'Z' }, remaining: 1 } },
  });
  const { response, count } = await invoke('remove', { options: { position: 2 }, ctx });
  assert.deepEqual(calls.remove, [['guild-1', 2]]);
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.music.removedDone('Giden — Z', 1));
  assert.equal(json.color, COLORS.success);

  const error = new ValidationError(text.errors.invalidPosition);
  const failed = createCtx({ errors: { remove: error } });
  await assert.rejects(
    invoke('remove', { options: { position: 9 }, ctx: failed.ctx }),
    (err) => err === error,
  );
});

test('clear: guildId ile çağırır, temizlenen sayısı döner', async () => {
  const { ctx, calls } = createCtx({ results: { clear: { cleared: 4 } } });
  const { response, count } = await invoke('clear', { ctx });
  assert.deepEqual(calls.clear, [['guild-1']]);
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.music.clearedDone(4));
});

test('filter: preset → music.setFilter; yanıt Türkçe etiketli; servis ValidationError yakalanmaz', async () => {
  assert.equal(text.music.filterLabels.bassboost, 'Bass Boost');
  assert.equal(text.music.filterLabels.off, 'Kapalı');
  const { ctx, calls } = createCtx({ results: { setFilter: { filter: 'bassboost' } } });
  const { response, count } = await invoke('filter', {
    options: { preset: 'bassboost' },
    ctx,
  });
  assert.deepEqual(calls.setFilter, [['guild-1', 'bassboost']]);
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.music.filterSet(text.music.filterLabels.bassboost));

  const error = new ValidationError(text.errors.invalidFilter);
  const failed = createCtx({ errors: { setFilter: error } });
  await assert.rejects(
    invoke('filter', { options: { preset: 'nope' }, ctx: failed.ctx }),
    (err) => {
      assert.ok(err instanceof ValidationError);
      assert.equal(err.message, text.errors.invalidFilter);
      return true;
    },
  );
});

test('nowplaying: music.nowplaying(guildId) çağırır, kart embedi + butonlar döner', async () => {
  const snapshot = makeSnapshot({
    current: {
      title: 'Calan',
      author: 'A',
      uri: 'https://example.com/t',
      duration: 120000,
      isStream: false,
    },
    position: 1000,
    queueSize: 1,
    ping: 20,
  });
  const { ctx, calls } = createCtx({ results: { nowplaying: snapshot } });
  ctx.music.getSnapshot = () => snapshot;
  const starts = [];
  ctx.nowplaying = {
    startEphemeral(args) {
      starts.push(args);
    },
  };
  const { command, interaction, response, count } = await invoke('nowplaying', { ctx });
  assert.equal(command.ephemeral, true);
  assert.equal(command.defer, true);
  assert.deepEqual(calls.nowplaying, [['guild-1']]);
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, 'Calan');
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.music.status), text.music.playing);
  assert.equal(fields.get(text.music.volume), '🔊 %80');
  assert.equal(fields.get(text.music.queue), '📋 1');
  assert.equal(response.components.length, 3);
  const row = response.components[0].toJSON();
  assert.deepEqual(
    row.components.map((component) => component.custom_id),
    ['music:toggle', 'music:skip', 'music:stop', 'music:loop', 'music:shuffle'],
  );
  assert.deepEqual(
    response.components[1].toJSON().components.map((component) => component.custom_id),
    ['music:vol:down', 'music:vol:up', 'music:fav'],
  );
  const select = response.components[2].toJSON().components[0];
  assert.equal(select.custom_id, 'music:filter');
  assert.equal(select.options.length, FILTER_NAMES.length);
  assert.equal(starts.length, 1);
  assert.equal(starts[0].interaction, interaction);
  assert.equal(starts[0].guildId, 'guild-1');
  assert.equal(starts[0].getSnapshot('guild-1').current.title, 'Calan');

  const error = new QueueEmptyError(text.errors.nothingPlaying);
  const empty = createCtx({ errors: { nowplaying: error } });
  await assert.rejects(invoke('nowplaying', { ctx: empty.ctx }), (err) => err === error);
});

test('queue: boş kuyrukta sayfa 1/1 ve butonlar devre dışı', async () => {
  const { ctx } = createCtx();
  const { response, count } = await invoke('queue', { ctx });
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.queue.empty);
  assert.ok(json.footer.text.includes('Sayfa 1 / 1'));
  const row = response.components[0].toJSON();
  assert.deepEqual(
    row.components.map((component) => component.custom_id),
    ['queue:first:1', 'queue:prev:0', 'queue:refresh:1', 'queue:next:2', 'queue:last:1'],
  );
  assert.deepEqual(
    row.components.map((component) => component.disabled),
    [true, true, false, true, true],
  );
});

test('queue: 25 parçada page=3 → özet + 21-25 arası 5 satır, butonlar prev:2/next:4', async () => {
  const upcoming = Array.from({ length: 25 }, (_, index) => ({
    title: `T${index}`,
    author: `A${index}`,
    duration: 60000,
  }));
  const { ctx } = createCtx({ snapshot: makeSnapshot({ upcoming, queueSize: 25 }) });
  const { response, count } = await invoke('queue', { options: { page: 3 }, ctx });
  assert.equal(count, 1);
  const json = response.embeds[0].toJSON();
  const lines = json.description.split('\n');
  assert.equal(lines.length, 7);
  assert.equal(lines[0], text.queue.summary(25, formatDuration(25 * 60000)));
  assert.equal(lines[1], '');
  assert.ok(lines[2].includes('`21`'));
  assert.ok(lines[2].includes('T20'));
  assert.ok(lines[6].includes('`25`'));
  assert.ok(lines[6].includes('T24'));
  assert.ok(json.footer.text.includes('Sayfa 3 / 3'));
  const row = response.components[0].toJSON();
  assert.deepEqual(
    row.components.map((component) => component.custom_id),
    ['queue:first:1', 'queue:prev:2', 'queue:refresh:3', 'queue:next:4', 'queue:last:3'],
  );
  assert.deepEqual(
    row.components.map((component) => component.disabled),
    [false, false, false, true, true],
  );
});

test('queue: page aşımı clamp edilir, page yoksa 1; current satırı gösterilir', async () => {
  const upcoming = Array.from({ length: 25 }, (_, index) => ({
    title: `T${index}`,
    author: `A${index}`,
    duration: 60000,
  }));
  const { ctx } = createCtx({
    snapshot: makeSnapshot({
      current: { title: 'Calan', author: 'X', duration: 60000 },
      upcoming,
      queueSize: 26,
    }),
  });
  const over = await invoke('queue', { options: { page: 99 }, ctx });
  assert.equal(over.count, 1);
  const json = over.response.embeds[0].toJSON();
  assert.ok(json.footer.text.includes('Sayfa 3 / 3'));
  assert.ok(json.description.includes('`21`'));
  assert.ok(json.description.includes('T20'));
  const row = over.response.components[0].toJSON();
  assert.deepEqual(
    row.components.map((component) => component.custom_id),
    ['queue:first:1', 'queue:prev:2', 'queue:refresh:3', 'queue:next:4', 'queue:last:3'],
  );
  assert.equal(row.components[0].disabled, false);
  assert.equal(row.components[1].disabled, false);
  assert.equal(row.components[3].disabled, true);
  assert.equal(row.components[4].disabled, true);

  const first = await invoke('queue', { ctx });
  const firstJson = first.response.embeds[0].toJSON();
  assert.ok(firstJson.description.includes(`**${text.music.nowPlayingTitle}**`));
  assert.ok(firstJson.description.includes('Calan'));
  assert.ok(firstJson.description.includes('— X'));
  assert.ok(firstJson.description.includes('`01`'));
  assert.ok(firstJson.description.includes('T0'));
  assert.ok(firstJson.footer.text.includes('Sayfa 1 / 3'));
  assert.equal(first.response.components[0].toJSON().components[1].custom_id, 'queue:prev:0');
});

test('quality: kanal varken kbps/boost/auto/ping değerleri döner', async () => {
  const channel = { bitrate: 256000, guild: { premiumTier: 2 } };
  const guild = { channels: { cache: new Map([['v1', channel]]) } };
  const { ctx, settingsCalls, lavalinkCalls } = createCtx({
    snapshot: makeSnapshot({ ping: 37 }),
    settings: { djRoleId: null, maxBitrate: true },
    lavalinkStatus: { ready: true, nodes: [{ name: 'n1' }] },
  });
  const { response, count } = await invoke('quality', { ctx, guild });
  assert.equal(count, 1);
  assert.deepEqual(settingsCalls, ['guild-1']);
  assert.equal(lavalinkCalls.length, 1);
  const json = response.embeds[0].toJSON();
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.quality.bitrate), '256 kbps');
  assert.equal(fields.get(text.quality.boost), '2');
  assert.equal(fields.get(text.quality.autoMaxBitrate), '256 kbps');
  assert.equal(fields.get(text.quality.volume), '🔊 %80');
  assert.equal(fields.get(text.quality.filter), '🎛️ off');
  assert.equal(fields.get(text.quality.nodeStatus), `${text.quality.ready} (1 node)`);
  assert.equal(fields.get(text.quality.ping), '37 ms');
  assert.equal(fields.get(text.quality.encoder), text.quality.encoderValue);
});

test('quality: kanal yokken —/kapalı, getStatus reddedilirse yine embed üretir', async () => {
  const snapshot = makeSnapshot({
    connected: false,
    voiceChannelId: null,
    volume: 10,
    ping: null,
  });
  const { ctx } = createCtx({
    snapshot,
    settings: { djRoleId: null, maxBitrate: true },
    lavalinkStatus: { ready: false, nodes: [] },
  });
  const first = await invoke('quality', { ctx });
  assert.equal(first.count, 1);
  const fields = fieldsByName(first.response.embeds[0].toJSON());
  assert.equal(fields.get(text.quality.bitrate), '—');
  assert.equal(fields.get(text.quality.boost), '—');
  assert.equal(fields.get(text.quality.autoMaxBitrate), text.quality.disabled);
  assert.equal(fields.get(text.quality.ping), '—');
  assert.equal(fields.get(text.quality.nodeStatus), `${text.quality.unavailable} (0 node)`);

  const failing = createCtx({
    snapshot,
    settings: { djRoleId: null, maxBitrate: false },
    lavalinkStatus: () => Promise.reject(new Error('node down')),
  });
  const second = await invoke('quality', { ctx: failing.ctx });
  assert.equal(second.count, 1);
  const failedFields = fieldsByName(second.response.embeds[0].toJSON());
  assert.equal(failedFields.get(text.quality.nodeStatus), `${text.quality.unavailable} (0 node)`);
  assert.equal(failedFields.get(text.quality.autoMaxBitrate), text.quality.disabled);

  const missingChannel = createCtx({
    snapshot: makeSnapshot({ voiceChannelId: 'v-yok', ping: 12 }),
    settings: { djRoleId: null, maxBitrate: true },
    lavalinkStatus: { ready: true, nodes: [] },
  });
  const third = await invoke('quality', {
    ctx: missingChannel.ctx,
    guild: { channels: { cache: new Map() } },
  });
  const absentFields = fieldsByName(third.response.embeds[0].toJSON());
  assert.equal(absentFields.get(text.quality.bitrate), '—');
  assert.equal(absentFields.get(text.quality.autoMaxBitrate), text.quality.disabled);
});

test('router: defer komutu deferReply + editReply, defer olmayan reply kullanır', async () => {
  const commands = await getCommands();
  const logger = { debug() {}, info() {}, warn() {}, error() {} };

  const deferCtx = createCtx({ results: { stop: { stopped: true } } });
  const handler = createInteractionHandler({
    commands,
    components: [],
    ctx: deferCtx.ctx,
    logger,
  });
  const deferred = makeInteraction({ type: 'command', commandName: 'stop' });
  await handler(deferred.interaction);
  assert.equal(deferred.deferredReplies.length, 1);
  assert.deepEqual(deferred.deferredReplies[0], {});
  assert.equal(deferred.replies.length, 0);
  assert.equal(deferred.edits.length, 1);
  assert.equal(deferred.edits[0].embeds.length, 1);

  const plainCtx = createCtx({ results: { pause: { changed: true, paused: true } } });
  const plainHandler = createInteractionHandler({
    commands,
    components: [],
    ctx: plainCtx.ctx,
    logger,
  });
  const plain = makeInteraction({ type: 'command', commandName: 'pause' });
  await plainHandler(plain.interaction);
  assert.equal(plain.deferredReplies.length, 0);
  assert.equal(plain.replies.length, 1);
  assert.equal(plain.edits.length, 0);
  assert.equal(plain.replies[0].embeds.length, 1);
});

test('router: nowplaying ephemeral deferReply kullanır, paylaşılan kanal kartı oluşturmaz', async () => {
  const commands = await getCommands();
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const snapshot = makeSnapshot({
    current: { title: 'Calan', author: 'A', duration: 1000 },
    queueSize: 1,
  });
  const { ctx } = createCtx({ results: { nowplaying: snapshot } });
  const handler = createInteractionHandler({ commands, components: [], ctx, logger });
  const f = makeInteraction({ type: 'command', commandName: 'nowplaying' });
  await handler(f.interaction);

  assert.equal(f.deferredReplies.length, 1);
  assert.equal(f.deferredReplies[0].flags, MessageFlags.Ephemeral);
  assert.equal(f.replies.length, 0);
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].embeds.length, 1);
  assert.equal('flags' in f.edits[0], false);
});

test('router: seek geçersiz süre ephemeral uyarı döner, filter servis hatası yakalanmaz', async () => {
  const commands = await getCommands();
  const logger = { debug() {}, info() {}, warn() {}, error() {} };

  const seekCtx = createCtx({ results: { seek: { position: 0 } } });
  const seekHandler = createInteractionHandler({
    commands,
    components: [],
    ctx: seekCtx.ctx,
    logger,
  });
  const seekInteraction = makeInteraction({
    type: 'command',
    commandName: 'seek',
    options: { time: 'abc' },
  });
  await seekHandler(seekInteraction.interaction);
  assert.equal(seekInteraction.deferredReplies.length, 1);
  assert.equal(seekInteraction.edits.length, 1);
  assert.equal(
    seekInteraction.edits[0].embeds[0].toJSON().description,
    text.errors.invalidDuration,
  );
  assert.equal(seekCtx.calls.seek.length, 0);

  const filterError = new ValidationError(text.errors.invalidFilter);
  const filterCtx = createCtx({ errors: { setFilter: filterError } });
  const filterHandler = createInteractionHandler({
    commands,
    components: [],
    ctx: filterCtx.ctx,
    logger,
  });
  const filterInteraction = makeInteraction({
    type: 'command',
    commandName: 'filter',
    options: { preset: 'nope' },
  });
  await filterHandler(filterInteraction.interaction);
  assert.equal(filterInteraction.replies.length, 1);
  assert.equal(filterInteraction.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(
    filterInteraction.replies[0].embeds[0].toJSON().description,
    text.errors.invalidFilter,
  );
  assert.equal(filterCtx.calls.setFilter.length, 1);
});

test('her komut execute sonunda en az bir embed yanıt payloadu üretir', async () => {
  const nowplayingSnapshot = makeSnapshot({
    current: { title: 'S', author: 'A', duration: 1000 },
    queueSize: 1,
  });
  const cases = {
    play: {
      options: { query: 'x' },
      results: {
        play: {
          added: 1,
          skipped: 0,
          startedTrack: { title: 'S', author: 'A' },
          current: { title: 'S', author: 'A' },
          queueSize: 1,
        },
      },
    },
    pause: { results: { pause: { changed: true, paused: true } } },
    resume: { results: { resume: { changed: true, paused: false } } },
    skip: { results: { skip: { skipped: 1, next: { title: 'S', author: 'A' }, queueSize: 1 } } },
    stop: { results: { stop: { stopped: true } } },
    seek: { options: { time: '0:30' }, results: { seek: { position: 30000 } } },
    volume: { options: { level: 50 }, results: { setVolume: { volume: 50 } } },
    loop: { options: { mode: 'track' }, results: { setLoop: { loop: 'track' } } },
    shuffle: { results: { shuffle: { count: 2 } } },
    remove: {
      options: { position: 1 },
      results: { remove: { removed: { title: 'S', author: 'A' }, remaining: 0 } },
    },
    clear: { results: { clear: { cleared: 2 } } },
    nowplaying: { results: { nowplaying: nowplayingSnapshot } },
    queue: {},
    filter: { options: { preset: 'off' }, results: { setFilter: { filter: 'off' } } },
    quality: {},
  };
  for (const name of COMMAND_NAMES) {
    const spec = cases[name];
    const { ctx } = createCtx({ results: spec.results });
    const { response, count } = await invoke(name, { options: spec.options ?? {}, ctx });
    assert.equal(count, 1, `${name} tek yanıt üretmeli`);
    assert.equal(response.embeds.length, 1, `${name} embed içermeli`);
  }
});
