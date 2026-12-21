import test from 'node:test';
import assert from 'node:assert/strict';
import { ApplicationCommandOptionType, InteractionContextType } from 'discord.js';
import { loadCommands, buildCommandPayloads } from '../src/handlers/commandHandler.js';
import { createInteractionHandler } from '../src/handlers/interactionRouter.js';
import { QueueEmptyError, NotFoundError, ValidationError } from '../src/core/errors.js';
import { COLORS } from '../src/ui/embeds.js';
import { text } from '../src/ui/text.js';
import { makeInteraction } from './helpers/fakeInteraction.js';

let cachedCommands = null;

async function getCommands() {
  if (!cachedCommands) {
    cachedCommands = await loadCommands('src/commands/music');
  }
  return cachedCommands;
}

function makeSnapshot(overrides = {}) {
  return {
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
    ...overrides,
  };
}

function createCtx({
  snapshot,
  saveResult,
  playResult,
  rows = [],
  removed = true,
  searchNamesResult = [],
  errors = {},
} = {}) {
  const calls = {
    getSnapshot: [],
    saveTracks: [],
    list: [],
    remove: [],
    searchNames: [],
    playPlaylist: [],
  };
  const playlists = {
    saveTracks(args) {
      calls.saveTracks.push(args);
      if (errors.saveTracks) throw errors.saveTracks;
      return (
        saveResult ?? {
          playlist: { id: 1, name: args.name, trackCount: args.tracks.length },
          truncated: 0,
        }
      );
    },
    list(args) {
      calls.list.push(args);
      if (errors.list) throw errors.list;
      return rows;
    },
    remove(args) {
      calls.remove.push(args);
      if (errors.remove) throw errors.remove;
      return removed;
    },
    searchNames(args) {
      calls.searchNames.push(args);
      if (errors.searchNames) throw errors.searchNames;
      return searchNamesResult;
    },
  };
  const music = {
    getSnapshot(guildId) {
      calls.getSnapshot.push(guildId);
      return snapshot ?? makeSnapshot();
    },
    async playPlaylist(args) {
      calls.playPlaylist.push(args);
      if (errors.playPlaylist) throw errors.playPlaylist;
      return (
        playResult ?? {
          name: args.name,
          added: 0,
          skipped: 0,
          failed: 0,
          startedTrack: null,
        }
      );
    },
  };
  const ctx = {
    config: {},
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    text,
    music,
    playlists,
    settings: { get: () => ({ djRoleId: null }) },
    commands: new Map(),
  };
  return { ctx, calls };
}

async function invoke(subcommand, { options = {}, ctx, member, guild, channel } = {}) {
  const commands = await getCommands();
  const command = commands.get('playlist');
  const f = makeInteraction({
    type: 'command',
    commandName: 'playlist',
    options: { subcommand, ...options },
    member,
    guild,
    channel,
  });
  await command.execute(f.interaction, ctx);
  const response = f.replies[0] ?? f.edits[0] ?? f.followUps[0] ?? null;
  return {
    command,
    interaction: f.interaction,
    response,
    replies: f.replies,
    edits: f.edits,
    followUps: f.followUps,
  };
}

function fieldsByName(json) {
  return new Map((json.fields ?? []).map((field) => [field.name, field.value]));
}

async function playlistPayload() {
  const commands = await getCommands();
  return buildCommandPayloads(commands).find((payload) => payload.name === 'playlist');
}

test('playlist metadata: alt komutlar, seçenekler, autocomplete ve defer bayrağı', async () => {
  const commands = await getCommands();
  const command = commands.get('playlist');
  assert.ok(command);
  assert.equal(command.category, 'music');
  assert.equal(command.defer, true);
  assert.equal(typeof command.autocomplete, 'function');

  const payload = await playlistPayload();
  assert.equal(payload.description, text.commands.playlist);
  assert.deepEqual(payload.contexts, [InteractionContextType.Guild]);
  assert.deepEqual(
    payload.options.map((option) => [option.name, option.type]),
    [
      ['save', ApplicationCommandOptionType.Subcommand],
      ['play', ApplicationCommandOptionType.Subcommand],
      ['list', ApplicationCommandOptionType.Subcommand],
      ['delete', ApplicationCommandOptionType.Subcommand],
    ],
  );
  const subs = new Map(payload.options.map((option) => [option.name, option]));
  for (const name of ['save', 'play', 'delete']) {
    const subOptions = subs.get(name).options;
    assert.equal(subOptions.length, 1);
    assert.equal(subOptions[0].name, 'name');
    assert.equal(subOptions[0].type, ApplicationCommandOptionType.String);
    assert.equal(subOptions[0].required, true);
    assert.equal(subOptions[0].description, text.commands.options.name);
  }
  assert.equal(subs.get('play').options[0].autocomplete, true);
  assert.equal(subs.get('delete').options[0].autocomplete, true);
  assert.equal((subs.get('list').options ?? []).length, 0);
});

test('save: çalan parça + kuyruk sırasıyla kaydedilir, embed ad ve parça sayısını gösterir', async () => {
  const current = { title: 'Calan', author: 'A', uri: 'https://example.com/1' };
  const upcoming = [
    { title: 'Siradaki 1', author: 'B', uri: 'https://example.com/2' },
    { title: 'Siradaki 2', author: 'C', uri: 'https://example.com/3' },
  ];
  const { ctx, calls } = createCtx({
    snapshot: makeSnapshot({ connected: true, current, upcoming }),
    saveResult: { playlist: { id: 5, name: 'Favori', trackCount: 3 }, truncated: 0 },
  });
  const { response, replies } = await invoke('save', {
    options: { name: 'Favori' },
    ctx,
    member: { id: 'member-1' },
    guild: { id: 'guild-1' },
  });
  assert.equal(replies.length, 1);
  assert.deepEqual(calls.getSnapshot, ['guild-1']);
  assert.deepEqual(calls.saveTracks, [
    { userId: 'user-1', guildId: 'guild-1', name: 'Favori', tracks: [current, ...upcoming] },
  ]);
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.playlist.saveTitle);
  assert.equal(json.description, text.playlist.saved('Favori', 3));
  assert.equal(json.color, COLORS.success);
  assert.equal((json.fields ?? []).length, 0);
});

test('save: current yoksa sadece upcoming kaydedilir', async () => {
  const upcoming = [{ title: 'T', author: 'A', uri: 'https://example.com/2' }];
  const { ctx, calls } = createCtx({ snapshot: makeSnapshot({ current: null, upcoming }) });
  await invoke('save', { options: { name: 'Sadece Kuyruk' }, ctx });
  assert.deepEqual(calls.saveTracks[0].tracks, upcoming);
});

test('save: boş kuyrukta QueueEmptyError fırlatır, saveTracks çağrılmaz', async () => {
  const { ctx, calls } = createCtx({ snapshot: makeSnapshot({ current: null, upcoming: [] }) });
  await assert.rejects(invoke('save', { options: { name: 'Bos' }, ctx }), (err) => {
    assert.ok(err instanceof QueueEmptyError);
    assert.equal(err.message, text.errors.queueEmpty);
    return true;
  });
  assert.equal(calls.saveTracks.length, 0);
});

test('save: truncated > 0 uyarı alanı ve warning rengi üretir', async () => {
  const { ctx } = createCtx({
    snapshot: makeSnapshot({ current: { title: 'T', uri: 'https://example.com/1' } }),
    saveResult: { playlist: { id: 1, name: 'Uzun', trackCount: 100 }, truncated: 2 },
  });
  const { response } = await invoke('save', { options: { name: 'Uzun' }, ctx });
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.playlist.saved('Uzun', 100));
  assert.equal(fieldsByName(json).get(text.common.info), text.playlist.truncated(2));
  assert.equal(json.color, COLORS.warning);
});

test('save: servis hatası yutulmaz', async () => {
  const error = new ValidationError(text.errors.playlistLimit);
  const { ctx } = createCtx({
    snapshot: makeSnapshot({ current: { title: 'T', uri: 'https://example.com/1' } }),
    errors: { saveTracks: error },
  });
  await assert.rejects(invoke('save', { options: { name: 'X' }, ctx }), (err) => err === error);
});

test('play: playPlaylist doğru argümanlarla çağrılır, başlayan parça ve sayaçlar gösterilir', async () => {
  const startedTrack = { title: 'Baslangic', author: 'A' };
  const { ctx, calls } = createCtx({
    playResult: { name: 'Favori', added: 3, skipped: 1, failed: 2, startedTrack },
  });
  const { response, interaction } = await invoke('play', {
    options: { name: 'Favori' },
    ctx,
    member: { id: 'member-1' },
    guild: { id: 'guild-1' },
    channel: { id: 'text-chan-9' },
  });
  assert.deepEqual(calls.playPlaylist, [
    {
      guild: interaction.guild,
      member: interaction.member,
      textChannelId: 'text-chan-9',
      name: 'Favori',
    },
  ]);
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.playlist.playStarted);
  assert.ok(json.description.includes('Favori'));
  assert.ok(json.description.includes('Baslangic'));
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.playlist.added), '3');
  assert.equal(fields.get(text.playlist.skipped), '1');
  assert.equal(fields.get(text.playlist.failed), '2');
  assert.equal(fields.get(text.common.info), text.playlist.failedWarning(2));
  assert.equal(json.color, COLORS.warning);
});

test('play: startedTrack yoksa kuyruğa eklendi embedi döner ve uyarı yoksa success', async () => {
  const { ctx } = createCtx({
    playResult: { name: 'Liste', added: 4, skipped: 0, failed: 0, startedTrack: null },
  });
  const { response } = await invoke('play', { options: { name: 'Liste' }, ctx });
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.playlist.playQueued);
  assert.equal(json.description, text.playlist.playQueuedDescription('Liste', 4));
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.playlist.added), '4');
  assert.equal(fields.get(text.playlist.skipped), '0');
  assert.equal(fields.get(text.playlist.failed), '0');
  assert.equal(fields.has(text.common.info), false);
  assert.equal(json.color, COLORS.success);
});

test('play: servis hatası (NotFoundError) yutulmaz', async () => {
  const error = new NotFoundError(text.errors.playlistNotFound);
  const { ctx } = createCtx({ errors: { playPlaylist: error } });
  await assert.rejects(invoke('play', { options: { name: 'Yok' }, ctx }), (err) => err === error);
});

test('list: boşsa bilgi embedi döner', async () => {
  const { ctx, calls } = createCtx({ rows: [] });
  const { response } = await invoke('list', {
    ctx,
    member: { id: 'member-1' },
    guild: { id: 'guild-1' },
  });
  assert.deepEqual(calls.list, [{ userId: 'user-1', guildId: 'guild-1' }]);
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.playlist.listTitle);
  assert.equal(json.description, text.playlist.listEmpty);
  assert.equal(json.color, COLORS.info);
});

test('list: en fazla 20 satır ad ve parça sayısı listelenir', async () => {
  const rows = Array.from({ length: 25 }, (_, index) => ({
    id: index + 1,
    name: `Liste ${index + 1}`,
    trackCount: index + 1,
    updatedAt: index,
  }));
  const { ctx } = createCtx({ rows });
  const { response } = await invoke('list', { ctx });
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.playlist.listTitle);
  const lines = json.description.split('\n');
  assert.equal(lines.length, 20);
  assert.equal(lines[0], text.playlist.listLine('Liste 1', 1));
  assert.equal(lines[19], text.playlist.listLine('Liste 20', 20));
  assert.equal(json.description.includes('Liste 21'), false);
  assert.equal(json.color, COLORS.primary);
});

test('delete: silinen playlist için başarı embedi, olmayan için NotFoundError', async () => {
  const ok = createCtx({ removed: true });
  const first = await invoke('delete', {
    options: { name: 'Favori' },
    ctx: ok.ctx,
    member: { id: 'member-1' },
    guild: { id: 'guild-1' },
  });
  assert.deepEqual(ok.calls.remove, [{ userId: 'user-1', guildId: 'guild-1', name: 'Favori' }]);
  const json = first.response.embeds[0].toJSON();
  assert.equal(json.title, text.playlist.deleteTitle);
  assert.equal(json.description, text.playlist.deleted('Favori'));
  assert.equal(json.color, COLORS.success);

  const missing = createCtx({ removed: false });
  await assert.rejects(invoke('delete', { options: { name: 'Yok' }, ctx: missing.ctx }), (err) => {
    assert.ok(err instanceof NotFoundError);
    assert.equal(err.message, text.errors.playlistNotFound);
    return true;
  });
});

test('autocomplete: query aktarımı, kullanıcı/guild ve en fazla 25 öneri', async () => {
  const names = Array.from({ length: 30 }, (_, index) => `Liste ${index}`);
  const { ctx, calls } = createCtx({ searchNamesResult: names });
  const commands = await getCommands();
  const command = commands.get('playlist');
  const f = makeInteraction({
    type: 'autocomplete',
    commandName: 'playlist',
    userId: 'u-9',
    guildId: 'g-7',
    options: {
      getFocused: () => ({ name: 'name', value: 'lis' }),
      getString: () => null,
    },
  });
  await command.autocomplete(f.interaction, ctx);
  assert.deepEqual(calls.searchNames, [{ userId: 'u-9', guildId: 'g-7', query: 'lis', limit: 25 }]);
  assert.equal(f.autocomplete.length, 1);
  assert.equal(f.autocomplete[0].length, 25);
  assert.deepEqual(f.autocomplete[0][0], { name: 'Liste 0', value: 'Liste 0' });
  assert.deepEqual(f.autocomplete[0][24], { name: 'Liste 24', value: 'Liste 24' });
});

test('autocomplete: string focused değeri ve boş focused güvenle çalışır', async () => {
  const commands = await getCommands();
  const command = commands.get('playlist');

  const strCtx = createCtx({ searchNamesResult: ['Rock'] });
  const strFocused = makeInteraction({
    type: 'autocomplete',
    commandName: 'playlist',
    options: { getFocused: () => 'rock', getString: () => null },
  });
  await command.autocomplete(strFocused.interaction, strCtx.ctx);
  assert.equal(strCtx.calls.searchNames[0].query, 'rock');
  assert.deepEqual(strFocused.autocomplete[0], [{ name: 'Rock', value: 'Rock' }]);

  const nullCtx = createCtx({ searchNamesResult: [] });
  const nullFocused = makeInteraction({
    type: 'autocomplete',
    commandName: 'playlist',
    options: { getFocused: () => null, getString: () => null },
  });
  await command.autocomplete(nullFocused.interaction, nullCtx.ctx);
  assert.equal(nullCtx.calls.searchNames[0].query, '');
  assert.deepEqual(nullFocused.autocomplete[0], []);
});

test('autocomplete: router searchNames hatasında respond([]) çağırır', async () => {
  const commands = await getCommands();
  const { ctx } = createCtx({ errors: { searchNames: new Error('db hatası') } });
  const handler = createInteractionHandler({
    commands,
    components: [],
    ctx,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const f = makeInteraction({
    type: 'autocomplete',
    commandName: 'playlist',
    options: { getFocused: () => ({ name: 'name', value: 'x' }), getString: () => null },
  });
  await handler(f.interaction);
  assert.equal(f.autocomplete.length, 1);
  assert.deepEqual(f.autocomplete[0], []);
});

test('router: playlist defer:true → normal deferReply ve yanıt editReply', async () => {
  const commands = await getCommands();
  const { ctx, calls } = createCtx({
    snapshot: makeSnapshot({ current: { title: 'T', uri: 'https://example.com/1' } }),
  });
  ctx.playlists.list = (args) => {
    calls.list.push(args);
    return [];
  };
  const handler = createInteractionHandler({
    commands,
    components: [],
    ctx,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const f = makeInteraction({
    type: 'command',
    commandName: 'playlist',
    options: { subcommand: 'list' },
  });
  await handler(f.interaction);
  assert.equal(f.deferredReplies.length, 1);
  assert.deepEqual(f.deferredReplies[0], {});
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].embeds.length, 1);
  assert.equal(f.replies.length, 0);
});
