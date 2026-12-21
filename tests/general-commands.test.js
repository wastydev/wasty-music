import test from 'node:test';
import assert from 'node:assert/strict';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { loadCommands } from '../src/handlers/commandHandler.js';
import { createInteractionHandler } from '../src/handlers/interactionRouter.js';
import { PermissionError } from '../src/core/errors.js';
import { text } from '../src/ui/text.js';
import { formatDuration } from '../src/utils/format.js';
import { createTempDb } from './helpers/tempDb.js';
import { makeInteraction } from './helpers/fakeInteraction.js';

const EXPECTED_GENERAL = ['help', 'ping', 'health'];

let cachedGeneral = null;
let cachedAll = null;

async function getGeneralCommands() {
  if (!cachedGeneral) {
    cachedGeneral = await loadCommands('src/commands/general');
  }
  return cachedGeneral;
}

async function getAllCommands() {
  if (!cachedAll) {
    const music = await loadCommands('src/commands/music');
    const general = await getGeneralCommands();
    cachedAll = new Map([...music.entries(), ...general.entries()]);
  }
  return cachedAll;
}

function fieldsByName(json) {
  return new Map((json.fields ?? []).map((field) => [field.name, field.value]));
}

function createGeneralCtx({ db, lavalink, music, config = { ownerIds: [] }, startedAt } = {}) {
  const ctx = {
    config,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    text,
    commands: new Map(),
    db: db ?? { pragma: () => 'ok', exec() {}, prepare: () => ({ all: () => [] }) },
    lavalink: lavalink ?? { getStatus: async () => ({ ready: true, nodes: [] }) },
    music: music ?? {
      getStats: () => ({ connectedGuilds: 0, activeTracks: 0, queuedTracks: 0 }),
    },
    startedAt: startedAt ?? Date.now(),
  };
  return { ctx };
}

async function invoke(name, { options = {}, ctx, userId, guildId, member, permissions } = {}) {
  const commands = await getGeneralCommands();
  const command = commands.get(name);
  const f = makeInteraction({
    type: 'command',
    commandName: name,
    options,
    userId,
    guildId,
    member,
    permissions,
  });
  await command.execute(f.interaction, ctx);
  const response = f.replies[0] ?? f.edits[0] ?? f.followUps[0] ?? null;
  return { command, interaction: f.interaction, response, replies: f.replies, edits: f.edits };
}

test('loadCommands general: help, ping, health yükler ve metadata tutarlıdır', async () => {
  const commands = await getGeneralCommands();
  assert.equal(commands.size, 3);
  assert.deepEqual([...commands.keys()].sort(), [...EXPECTED_GENERAL].sort());
  for (const [name, command] of commands) {
    assert.equal(command.category, 'general');
    assert.equal(typeof command.execute, 'function');
    const payload = command.data.toJSON();
    assert.equal(payload.name, name);
    assert.equal(payload.description, text.commands[name]);
    assert.ok(payload.description.length > 0);
    assert.deepEqual(payload.contexts, [InteractionContextType.Guild]);
  }
  const help = commands.get('help');
  assert.equal(Boolean(help.defer), false);
  assert.equal(Boolean(help.ephemeral), false);
  const ping = commands.get('ping');
  assert.equal(Boolean(ping.defer), false);
  assert.equal(Boolean(ping.ephemeral), false);
  const health = commands.get('health');
  assert.equal(health.defer, true);
  assert.equal(health.ephemeral, true);
});

test('help: 22 komutun tamamının adını ve açıklamasını içerir, public yanıt döner', async () => {
  const all = await getAllCommands();
  assert.equal(all.size, 22);
  const { ctx } = createGeneralCtx();
  ctx.commands = all;
  const { response, replies, interaction } = await invoke('help', { ctx });
  assert.equal(replies.length, 1);
  assert.equal(interaction.deferred, false);
  const json = response.embeds[0].toJSON();
  assert.ok(json.description.length > 0);
  for (const [name, command] of all) {
    const description = command.data.description ?? command.description;
    assert.ok(json.description.includes(`/${name}`), `/help ${name} içermeli`);
    assert.ok(json.description.includes(description), `/help ${name} açıklamasını içermeli`);
  }
  assert.ok(json.footer.text.includes(text.help.footer));
});

test('help: router üzerinden defer etmeden public reply kullanır', async () => {
  const general = await getGeneralCommands();
  const all = await getAllCommands();
  const { ctx } = createGeneralCtx();
  ctx.commands = all;
  const handler = createInteractionHandler({
    commands: general,
    components: [],
    ctx,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const f = makeInteraction({ type: 'command', commandName: 'help' });
  await handler(f.interaction);
  assert.equal(f.deferredReplies.length, 0);
  assert.equal(f.replies.length, 1);
  assert.equal(f.edits.length, 0);
  assert.equal('flags' in f.replies[0], false);
  assert.equal(f.replies[0].embeds.length, 1);
});

test('ping: ws.ping ve uptime değerlerini ms ve formatDuration ile gösterir', async () => {
  const { ctx } = createGeneralCtx();
  const commands = await getGeneralCommands();
  const command = commands.get('ping');
  const f = makeInteraction({ type: 'command', commandName: 'ping' });
  f.interaction.client = { ws: { ping: 42.9 }, uptime: 125_000 };
  await command.execute(f.interaction, ctx);
  assert.equal(f.replies.length, 1);
  const json = f.replies[0].embeds[0].toJSON();
  assert.equal(
    json.description,
    `${text.ping.latency(42)}\n${text.ping.uptime(formatDuration(125_000))}`,
  );
  assert.ok(json.description.includes('2:05'));
});

test('ping: sıfır/negatif ping ve uptime değerleri 0 kullanır', async () => {
  const { ctx } = createGeneralCtx();
  const commands = await getGeneralCommands();
  const command = commands.get('ping');

  const negative = makeInteraction({ type: 'command', commandName: 'ping' });
  negative.interaction.client = { ws: { ping: -15 }, uptime: -500 };
  await command.execute(negative.interaction, ctx);
  const json = negative.replies[0].embeds[0].toJSON();
  assert.equal(json.description, `${text.ping.latency(0)}\n${text.ping.uptime(formatDuration(0))}`);

  const missing = makeInteraction({ type: 'command', commandName: 'ping' });
  missing.interaction.client = {};
  await command.execute(missing.interaction, ctx);
  const missingJson = missing.replies[0].embeds[0].toJSON();
  assert.equal(
    missingJson.description,
    `${text.ping.latency(0)}\n${text.ping.uptime(formatDuration(0))}`,
  );
});

test('health: ManageGuild olmayan normal üye PermissionError alır', async () => {
  const { ctx } = createGeneralCtx({ config: { ownerIds: ['owner-1'] } });
  await assert.rejects(
    invoke('health', {
      ctx,
      userId: 'normal-user',
      guildId: 'guild-1',
      member: { id: 'normal-user' },
      permissions: () => false,
    }),
    (err) => {
      assert.ok(err instanceof PermissionError);
      assert.equal(err.message, text.errors.forbidden);
      return true;
    },
  );
});

test('health: ownerIds içindeki kullanıcı embed üretir', async () => {
  const { db, cleanup } = createTempDb();
  try {
    const startedAt = Date.now() - 65_000;
    const { ctx } = createGeneralCtx({
      db,
      config: { ownerIds: ['owner-1'] },
      lavalink: { getStatus: async () => ({ ready: true, nodes: [{ name: 'n1' }] }) },
      music: { getStats: () => ({ connectedGuilds: 3, activeTracks: 1, queuedTracks: 4 }) },
      startedAt,
    });
    const { response } = await invoke('health', {
      ctx,
      userId: 'owner-1',
      guildId: 'guild-1',
      member: { id: 'owner-1' },
      permissions: () => false,
    });
    const json = response.embeds[0].toJSON();
    assert.equal(json.title, text.health.title);
    const fields = fieldsByName(json);
    assert.ok(fields.has(text.health.uptime));
    assert.match(fields.get(text.health.uptime), /^\d+:\d{2}$/);
    assert.match(fields.get(text.health.memory), /^\d+ MB$/);
    assert.equal(fields.get(text.health.database), text.health.ok);
    assert.equal(fields.get(text.health.migrations), text.health.migrationValue(1, 1));
    assert.equal(fields.get(text.health.lavalink), text.health.lavalinkValue(true, 1));
    assert.equal(fields.get(text.health.guilds), '3');
    assert.equal(fields.get(text.health.activeTracks), '1');
    assert.equal(fields.get(text.health.queuedTracks), '4');
  } finally {
    cleanup();
  }
});

test('health: ManageGuild izni olan üye embed üretir ve router ephemeral defer kullanır', async () => {
  const general = await getGeneralCommands();
  const { db, cleanup } = createTempDb();
  try {
    const { ctx } = createGeneralCtx({
      db,
      config: { ownerIds: [] },
      lavalink: { getStatus: async () => ({ ready: false, nodes: [] }) },
      music: { getStats: () => ({ connectedGuilds: 0, activeTracks: 0, queuedTracks: 0 }) },
    });
    const handler = createInteractionHandler({
      commands: general,
      components: [],
      ctx,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    });
    const f = makeInteraction({
      type: 'command',
      commandName: 'health',
      userId: 'mod-1',
      guildId: 'guild-1',
      member: { id: 'mod-1' },
      permissions: (bit) => bit === PermissionFlagsBits.ManageGuild,
    });
    await handler(f.interaction);
    assert.equal(f.deferredReplies.length, 1);
    assert.equal(f.deferredReplies[0].flags, MessageFlags.Ephemeral);
    assert.equal(f.replies.length, 0);
    assert.equal(f.edits.length, 1);
    const json = f.edits[0].embeds[0].toJSON();
    assert.equal(json.title, text.health.title);
    const fields = fieldsByName(json);
    assert.equal(fields.get(text.health.database), text.health.ok);
    assert.equal(fields.get(text.health.migrations), text.health.migrationValue(1, 1));
    assert.equal(fields.get(text.health.lavalink), text.health.lavalinkValue(false, 0));
    assert.equal(fields.get(text.health.guilds), '0');
    assert.equal(fields.get(text.health.activeTracks), '0');
    assert.equal(fields.get(text.health.queuedTracks), '0');
  } finally {
    cleanup();
  }
});

test('health: router üzerinden yetkisiz üye ephemeral forbidden mesajı alır', async () => {
  const general = await getGeneralCommands();
  const { ctx } = createGeneralCtx({ config: { ownerIds: [] } });
  const handler = createInteractionHandler({
    commands: general,
    components: [],
    ctx,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const f = makeInteraction({
    type: 'command',
    commandName: 'health',
    userId: 'normal-user',
    guildId: 'guild-1',
    member: { id: 'normal-user' },
    permissions: () => false,
  });
  await handler(f.interaction);
  assert.equal(f.deferredReplies.length, 1);
  assert.equal(f.deferredReplies[0].flags, MessageFlags.Ephemeral);
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].embeds[0].toJSON().description, text.errors.forbidden);
});
