import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ApplicationCommandOptionType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { loadCommands, buildCommandPayloads } from '../src/handlers/commandHandler.js';
import { createInteractionHandler } from '../src/handlers/interactionRouter.js';
import { ValidationError, VoiceError } from '../src/core/errors.js';
import { COLORS } from '../src/ui/embeds.js';
import { text } from '../src/ui/text.js';
import { makeInteraction } from './helpers/fakeInteraction.js';

const EXPECTED_NAMES = [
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
  'playlist',
  '247',
  'dj',
  'settings',
];

let cachedCommands = null;

async function getCommands() {
  if (!cachedCommands) {
    cachedCommands = await loadCommands('src/commands/music');
  }
  return cachedCommands;
}

async function payloadByName(name) {
  const commands = await getCommands();
  return buildCommandPayloads(commands).find((payload) => payload.name === name);
}

function optionMap(payload) {
  return new Map((payload.options ?? []).map((option) => [option.name, option]));
}

function fieldsByName(json) {
  return new Map((json.fields ?? []).map((field) => [field.name, field.value]));
}

function createAdminCtx({
  settingsRow,
  updateResult,
  set247Result,
  updateError,
  set247Error,
} = {}) {
  const calls = {
    settingsGet: [],
    settingsUpdate: [],
    set247: [],
  };
  const row = settingsRow ?? {
    guildId: 'guild-1',
    djRoleId: null,
    stay247: false,
    stayChannelId: null,
    defaultVolume: 80,
    maxBitrate: true,
  };
  const ctx = {
    config: {},
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    text,
    settings: {
      get(guildId) {
        calls.settingsGet.push(guildId);
        return calls.settingsUpdate.length > 0
          ? (updateResult ?? { ...row, guildId })
          : { ...row, guildId };
      },
      update(guildId, patch) {
        calls.settingsUpdate.push([guildId, patch]);
        if (updateError) throw updateError;
        return updateResult ?? { ...row, guildId, ...patch };
      },
    },
    music: {
      async set247(args) {
        calls.set247.push(args);
        if (set247Error) throw set247Error;
        return set247Result ?? { guildId: args.guild?.id };
      },
    },
    playlists: {},
    commands: new Map(),
  };
  return { ctx, calls };
}

async function invoke(name, { options = {}, ctx, member, guild, permissions } = {}) {
  const commands = await getCommands();
  const command = commands.get(name);
  const f = makeInteraction({
    type: 'command',
    commandName: name,
    options,
    member,
    guild,
    permissions,
  });
  await command.execute(f.interaction, ctx);
  const response = f.replies[0] ?? f.edits[0] ?? f.followUps[0] ?? null;
  return { command, interaction: f.interaction, response, replies: f.replies, edits: f.edits };
}

test('loadCommands music: 19 komut yükler, isimler benzersiz ve tümü music kategorisinde', async () => {
  const commands = await getCommands();
  assert.equal(commands.size, 19);
  assert.deepEqual([...commands.keys()].sort(), [...EXPECTED_NAMES].sort());
  for (const command of commands.values()) {
    assert.equal(command.category, 'music');
    assert.equal(typeof command.execute, 'function');
  }
});

test('247 metadata: ManageGuild izni, ephemeral, Guild contexti ve off boolean seçeneği', async () => {
  const commands = await getCommands();
  const command = commands.get('247');
  assert.deepEqual(command.userPermissions, [PermissionFlagsBits.ManageGuild]);
  assert.equal(command.ephemeral, true);
  assert.equal(command.dj, undefined);

  const payload = await payloadByName('247');
  assert.equal(payload.description, text.commands['247']);
  assert.deepEqual(payload.contexts, [InteractionContextType.Guild]);
  const options = optionMap(payload);
  assert.equal(options.size, 1);
  const off = options.get('off');
  assert.equal(off.type, ApplicationCommandOptionType.Boolean);
  assert.ok(!off.required);
  assert.equal(off.description, text.commands.options.off);
});

test('247: off verilmeden kanal yoksa VoiceError, set247 çağrılmaz', async () => {
  const { ctx, calls } = createAdminCtx();
  await assert.rejects(invoke('247', { ctx, member: {}, guild: { id: 'guild-1' } }), (err) => {
    assert.ok(err instanceof VoiceError);
    assert.equal(err.message, text.errors.notInVoice);
    return true;
  });
  assert.equal(calls.set247.length, 0);
});

test('247: üye kanalındaysa set247 enabled:true channelId ile çağrılır', async () => {
  const { ctx, calls } = createAdminCtx();
  const { response, interaction } = await invoke('247', {
    ctx,
    member: { id: 'm1', voice: { channel: { id: 'vc-42' } } },
    guild: { id: 'guild-1' },
  });
  assert.deepEqual(calls.set247, [{ guild: interaction.guild, channelId: 'vc-42', enabled: true }]);
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.admin.stayOn('vc-42'));
  assert.equal(json.color, COLORS.success);
});

test('247: off:true kanal olmasa da enabled:false çağırır ve kapatma embedi döner', async () => {
  const { ctx, calls } = createAdminCtx();
  const { response, interaction } = await invoke('247', {
    options: { off: true },
    ctx,
    member: { id: 'm1' },
    guild: { id: 'guild-1' },
  });
  assert.deepEqual(calls.set247, [{ guild: interaction.guild, enabled: false }]);
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.admin.stayOff);
  assert.equal(json.color, COLORS.success);
});

test('247: off:false kanal yoksa yine VoiceError verir', async () => {
  const { ctx, calls } = createAdminCtx();
  await assert.rejects(
    invoke('247', { options: { off: false }, ctx, member: {}, guild: { id: 'guild-1' } }),
    (err) => err instanceof VoiceError && err.message === text.errors.notInVoice,
  );
  assert.equal(calls.set247.length, 0);
});

test('dj metadata: role ROLE seçeneği opsiyonel, ManageGuild ve ephemeral', async () => {
  const commands = await getCommands();
  const command = commands.get('dj');
  assert.deepEqual(command.userPermissions, [PermissionFlagsBits.ManageGuild]);
  assert.equal(command.ephemeral, true);

  const payload = await payloadByName('dj');
  assert.equal(payload.description, text.commands.dj);
  assert.deepEqual(payload.contexts, [InteractionContextType.Guild]);
  const options = optionMap(payload);
  assert.equal(options.size, 1);
  const role = options.get('role');
  assert.equal(role.type, ApplicationCommandOptionType.Role);
  assert.ok(!role.required);
  assert.equal(role.description, text.commands.options.role);
});

test('dj: rol verilirse djRoleId ayarlanır, embed rollü döner', async () => {
  const { ctx, calls } = createAdminCtx({
    updateResult: { guildId: 'guild-1', djRoleId: 'role-9', defaultVolume: 80 },
  });
  const options = { getRole: () => ({ id: 'role-9' }), getString: () => null };
  const { response, interaction } = await invoke('dj', {
    options,
    ctx,
    member: { id: 'm1' },
    guild: { id: 'guild-1' },
  });
  assert.deepEqual(calls.settingsUpdate, [['guild-1', { djRoleId: 'role-9' }]]);
  assert.equal(interaction.guildId, 'guild-1');
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.admin.djSet('role-9'));
  assert.equal(json.color, COLORS.success);
});

test('dj: rol verilmezse djRoleId null temizlenir, kapatma embedi döner', async () => {
  const { ctx, calls } = createAdminCtx();
  const options = { getRole: () => null, getString: () => null };
  const { response } = await invoke('dj', {
    options,
    ctx,
    member: { id: 'm1' },
    guild: { id: 'guild-1' },
  });
  assert.deepEqual(calls.settingsUpdate, [['guild-1', { djRoleId: null }]]);
  const json = response.embeds[0].toJSON();
  assert.equal(json.description, text.admin.djCleared);
  assert.equal(json.color, COLORS.success);
});

test('settings metadata: alt komutlar, aralıklar, izin ve ephemeral', async () => {
  const commands = await getCommands();
  const command = commands.get('settings');
  assert.deepEqual(command.userPermissions, [PermissionFlagsBits.ManageGuild]);
  assert.equal(command.ephemeral, true);

  const payload = await payloadByName('settings');
  assert.equal(payload.description, text.commands.settings);
  assert.deepEqual(payload.contexts, [InteractionContextType.Guild]);
  const subs = optionMap(payload);
  assert.deepEqual([...subs.keys()], ['view', 'default-volume', 'max-bitrate']);
  assert.equal((subs.get('view').options ?? []).length, 0);

  const levelOption = subs.get('default-volume').options[0];
  assert.equal(levelOption.name, 'level');
  assert.equal(levelOption.type, ApplicationCommandOptionType.Integer);
  assert.equal(levelOption.required, true);
  assert.equal(levelOption.min_value, 0);
  assert.equal(levelOption.max_value, 150);
  assert.equal(levelOption.description, text.commands.options.level);

  const bitrateOption = subs.get('max-bitrate').options[0];
  assert.equal(bitrateOption.name, 'enabled');
  assert.equal(bitrateOption.type, ApplicationCommandOptionType.Boolean);
  assert.equal(bitrateOption.required, true);
  assert.equal(bitrateOption.description, text.commands.options.enabled);
});

test('settings view: güncel ayarları alanlar halinde döner', async () => {
  const row = {
    guildId: 'guild-1',
    djRoleId: 'role-3',
    stay247: true,
    stayChannelId: 'chan-3',
    defaultVolume: 65,
    maxBitrate: false,
  };
  const { ctx, calls } = createAdminCtx({ settingsRow: row });
  const { response } = await invoke('settings', {
    options: { subcommand: 'view' },
    ctx,
    member: { id: 'm1' },
    guild: { id: 'guild-1' },
  });
  assert.deepEqual(calls.settingsGet, ['guild-1']);
  assert.equal(calls.settingsUpdate.length, 0);
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.admin.settingsView);
  assert.equal(json.color, COLORS.primary);
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.admin.djRole), `<@&role-3>`);
  assert.equal(fields.get(text.admin.stay247), text.admin.enabled);
  assert.equal(fields.get(text.admin.stayChannel), `<#chan-3>`);
  assert.equal(fields.get(text.admin.defaultVolume), '%65');
  assert.equal(fields.get(text.admin.maxBitrate), text.admin.disabled);
});

test('settings default-volume: level ile update eder, güncel değeri gösterir', async () => {
  const { ctx, calls } = createAdminCtx({
    updateResult: {
      guildId: 'guild-1',
      djRoleId: null,
      stay247: false,
      stayChannelId: null,
      defaultVolume: 120,
      maxBitrate: true,
    },
  });
  const { response } = await invoke('settings', {
    options: { subcommand: 'default-volume', level: 120 },
    ctx,
    member: { id: 'm1' },
    guild: { id: 'guild-1' },
  });
  assert.deepEqual(calls.settingsUpdate, [['guild-1', { defaultVolume: 120 }]]);
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.admin.settingsUpdated);
  assert.equal(json.color, COLORS.success);
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.admin.defaultVolume), '%120');
  assert.equal(fields.get(text.admin.djRole), text.admin.none);
  assert.equal(fields.get(text.admin.stayChannel), text.admin.none);
  assert.equal(fields.get(text.admin.stay247), text.admin.disabled);
  assert.equal(fields.get(text.admin.maxBitrate), text.admin.enabled);
});

test('settings max-bitrate: enabled ile update eder, kapalı değeri gösterir', async () => {
  const { ctx, calls } = createAdminCtx({
    updateResult: {
      guildId: 'guild-1',
      djRoleId: null,
      stay247: false,
      stayChannelId: null,
      defaultVolume: 80,
      maxBitrate: false,
    },
  });
  const { response } = await invoke('settings', {
    options: { subcommand: 'max-bitrate', enabled: false },
    ctx,
    member: { id: 'm1' },
    guild: { id: 'guild-1' },
  });
  assert.deepEqual(calls.settingsUpdate, [['guild-1', { maxBitrate: false }]]);
  const json = response.embeds[0].toJSON();
  assert.equal(json.title, text.admin.settingsUpdated);
  const fields = fieldsByName(json);
  assert.equal(fields.get(text.admin.maxBitrate), text.admin.disabled);
});

test('settings default-volume: servis ValidationError yakalanmaz', async () => {
  const error = new ValidationError(text.errors.invalidVolume);
  const { ctx } = createAdminCtx({ updateError: error });
  await assert.rejects(
    invoke('settings', {
      options: { subcommand: 'default-volume', level: 999 },
      ctx,
      member: { id: 'm1' },
      guild: { id: 'guild-1' },
    }),
    (err) => err === error,
  );
});

test('settings: bilinmeyen alt komut servis çağırmadan hata verir', async () => {
  const { ctx, calls } = createAdminCtx();
  await assert.rejects(
    invoke('settings', {
      options: { subcommand: 'bogus' },
      ctx,
      member: { id: 'm1' },
      guild: { id: 'guild-1' },
    }),
    (err) => err instanceof ValidationError,
  );
  assert.equal(calls.settingsGet.length, 0);
  assert.equal(calls.settingsUpdate.length, 0);
});

test('router: ephemeral:true komutlar ephemeral deferReply ve respond → editReply kullanır', async () => {
  const commands = await getCommands();
  const logger = { debug() {}, info() {}, warn() {}, error() {} };

  const stay = createAdminCtx();
  const handler = createInteractionHandler({ commands, components: [], ctx: stay.ctx, logger });
  const f = makeInteraction({
    type: 'command',
    commandName: '247',
    member: { id: 'm1', voice: { channel: { id: 'vc-1' } } },
    guild: { id: 'guild-1' },
    permissions: () => true,
  });
  await handler(f.interaction);
  assert.equal(f.deferredReplies.length, 1);
  assert.equal(f.deferredReplies[0].flags, MessageFlags.Ephemeral);
  assert.equal(f.replies.length, 0);
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].embeds.length, 1);
  assert.equal(f.edits[0].embeds[0].toJSON().description, text.admin.stayOn('vc-1'));
  assert.equal(stay.calls.set247.length, 1);

  const settingsCtx = createAdminCtx({
    updateResult: {
      guildId: 'guild-1',
      djRoleId: 'role-5',
      stay247: false,
      stayChannelId: null,
      defaultVolume: 80,
      maxBitrate: true,
    },
  });
  const djHandler = createInteractionHandler({
    commands,
    components: [],
    ctx: settingsCtx.ctx,
    logger,
  });
  const dj = makeInteraction({
    type: 'command',
    commandName: 'dj',
    options: { role: null },
    member: { id: 'm1' },
    guild: { id: 'guild-1' },
    permissions: () => true,
  });
  await djHandler(dj.interaction);
  assert.equal(dj.deferredReplies.length, 1);
  assert.equal(dj.deferredReplies[0].flags, MessageFlags.Ephemeral);
  assert.equal(dj.replies.length, 0);
  assert.equal(dj.edits.length, 1);
  assert.equal(dj.edits[0].embeds[0].toJSON().description, text.admin.djCleared);
  assert.deepEqual(settingsCtx.calls.settingsUpdate, [['guild-1', { djRoleId: null }]]);
});

test('router: ManageGuild izni olmayan üye 247 komutunda forbidden alır, defer etmez', async () => {
  const commands = await getCommands();
  const { ctx, calls } = createAdminCtx();
  const handler = createInteractionHandler({
    commands,
    components: [],
    ctx,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const f = makeInteraction({
    type: 'command',
    commandName: '247',
    member: { id: 'm1', voice: { channel: { id: 'vc-1' } } },
    guild: { id: 'guild-1' },
    permissions: () => false,
  });
  await handler(f.interaction);
  assert.equal(f.deferredReplies.length, 0);
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(f.replies[0].embeds[0].toJSON().description, text.errors.forbidden);
  assert.equal(calls.set247.length, 0);
});
