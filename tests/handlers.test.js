import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InteractionContextType, PermissionFlagsBits, Routes, MessageFlags } from 'discord.js';
import { loadCommands, buildCommandPayloads } from '../src/handlers/commandHandler.js';
import { loadComponents, findComponent } from '../src/handlers/componentHandler.js';
import { createInteractionHandler } from '../src/handlers/interactionRouter.js';
import { deployCommands } from '../src/handlers/deployCommands.js';
import { canControl, assertCanControl } from '../src/utils/permissions.js';
import { respond } from '../src/core/respond.js';
import { UserError, PermissionError } from '../src/core/errors.js';
import { text } from '../src/ui/text.js';
import { makeInteraction } from './helpers/fakeInteraction.js';

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'handlers-test-'));
}

function writeFixture(dir, rel, content) {
  const target = join(dir, rel);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, content);
}

function commandFixtureSource(name) {
  return (
    [
      'const data = {',
      `  name: ${JSON.stringify(name)},`,
      "  description: 'test',",
      '  contexts: [0],',
      '  toJSON() {',
      '    return { name: this.name, description: this.description, contexts: this.contexts };',
      '  },',
      '};',
      "export default { data, category: 'general', execute(interaction) { return interaction.reply({ content: 'pong' }); } };",
    ].join('\n') + '\n'
  );
}

function makeCtx() {
  const loggerCalls = [];
  const logger = {
    debug() {},
    info() {},
    warn() {},
    error(arg) {
      loggerCalls.push(arg);
    },
  };
  const settingsStore = new Map();
  const settingsCalls = [];
  const ctx = {
    config: {},
    logger,
    text,
    settings: {
      get: (guildId) => {
        settingsCalls.push(guildId);
        return settingsStore.get(guildId) ?? { djRoleId: null };
      },
    },
    music: {},
    playlists: {},
    lavalink: {},
    nowplaying: {},
    db: {},
    commands: new Map(),
  };
  return { ctx, logger, loggerCalls, settingsCalls, settingsStore };
}

function makeCommand(overrides = {}) {
  return {
    data: { name: 'cmd', description: 'test' },
    category: 'general',
    execute: async () => {},
    ...overrides,
  };
}

function makeHandler(commands, components, ctx) {
  return createInteractionHandler({ commands, components, ctx, logger: ctx.logger });
}

function replyEmbedDescription(reply) {
  return reply.embeds[0].toJSON().description;
}

test('loadCommands temp fixture dizinini yükler', async (t) => {
  const dir = makeTempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFixture(dir, 'ping.js', commandFixtureSource('ping'));
  const commands = await loadCommands(dir);
  assert.equal(commands.size, 1);
  assert.ok(commands.has('ping'));
  const cmd = commands.get('ping');
  assert.equal(cmd.category, 'general');
  assert.equal(typeof cmd.execute, 'function');
  const json = cmd.data.toJSON();
  assert.deepEqual(json.contexts, [InteractionContextType.Guild]);
});

test('loadCommands `_` ile başlayan dosyaları atlar', async (t) => {
  const dir = makeTempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFixture(dir, '_helper.js', 'export default { category: "x" };\n');
  writeFixture(dir, 'ping.js', commandFixtureSource('ping'));
  const commands = await loadCommands(dir);
  assert.equal(commands.size, 1);
  assert.ok(commands.has('ping'));
});

test('loadCommands aynı isimde dosya reddetir', async (t) => {
  const dir = makeTempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFixture(dir, 'ping.js', commandFixtureSource('ping'));
  writeFixture(dir, join('sub', 'dup.js'), commandFixtureSource('ping'));
  await assert.rejects(loadCommands(dir));
});

test('loadCommands alt klasördeki komutları yükler', async (t) => {
  const dir = makeTempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFixture(dir, 'ping.js', commandFixtureSource('ping'));
  writeFixture(dir, join('sub', 'other.js'), commandFixtureSource('other'));
  const commands = await loadCommands(dir);
  assert.deepEqual([...commands.keys()].sort(), ['other', 'ping']);
});

test('loadCommands data.name olmayan dosyayı reddetir', async (t) => {
  const dir = makeTempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFixture(dir, 'helper.js', 'export default { category: "general" };\n');
  await assert.rejects(loadCommands(dir));
});

test('loadComponents customId ve match ile bileşen yükler', async (t) => {
  const dir = makeTempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFixture(dir, '_skip.js', 'export default { customId: "skip", execute() {} };\n');
  writeFixture(dir, 'btn.js', 'export default { customId: "music:play", execute() {} };\n');
  writeFixture(
    dir,
    join('sub', 'sel.js'),
    'export default { match: /^queue:\\d+$/, execute() {} };\n',
  );
  const components = await loadComponents(dir);
  assert.equal(components.length, 2);
  assert.equal(components[0].customId, 'music:play');
  assert.ok(components[1].match instanceof RegExp);
});

test('loadComponents customId veya match olmayan bileşen reddetir', async (t) => {
  const dir = makeTempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFixture(dir, 'bad.js', 'export default { execute() {} };\n');
  await assert.rejects(loadComponents(dir));
});

test('findComponent customId ve match', () => {
  const a = { customId: 'x', execute() {} };
  const re = { match: /^y:\d+$/, execute() {} };
  assert.equal(findComponent([a, re], 'x'), a);
  assert.equal(findComponent([a, re], 'y:5'), re);
  assert.equal(findComponent([a, re], 'z'), null);
});

test('findComponent global regexte sonIndex her çağrıda sıfırlanır', () => {
  const re = /^queue:next:\d+/g;
  const component = { match: re, execute() {} };
  const customId = 'queue:next:2';
  assert.equal(findComponent([component], customId), component);
  assert.equal(findComponent([component], customId), component);
});

test('findComponent cross-realm RegExp match kabul eder', () => {
  const foreign = vm.runInNewContext('/^foreign:\\d+$/');
  assert.equal(foreign instanceof RegExp, false);
  const component = { match: foreign, execute() {} };
  assert.equal(findComponent([component], 'foreign:7'), component);
  assert.equal(findComponent([component], 'foreign:x'), null);
});

test('buildCommandPayloads data.toJSON döndürür', () => {
  const data = {
    name: 'ping',
    description: 'p',
    toJSON: () => ({ name: 'ping', description: 'p' }),
  };
  const commands = new Map([['ping', { data }]]);
  const payloads = buildCommandPayloads(commands);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].name, 'ping');
});

test('bilinmeyen komut ephemeral hata embed döner', async () => {
  const { ctx } = makeCtx();
  const handler = makeHandler(new Map(), [], ctx);
  const f = makeInteraction({ commandName: 'nope' });
  await handler(f.interaction);
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.replies[0]), text.errors.notFound);
});

test('defer:true komut deferReply çağırır ve execute yanıtı editReply olur', async () => {
  const { ctx } = makeCtx();
  const command = makeCommand({
    defer: true,
    execute: async (interaction) => {
      await respond(interaction, { content: 'done' });
    },
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'cmd' });
  await handler(f.interaction);
  assert.equal(f.deferredReplies.length, 1);
  assert.deepEqual(f.deferredReplies[0], {});
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].content, 'done');
  assert.equal(f.interaction.deferred, true);
});

test('ephemeral:true komut deferReply ephemerals flag içerir, editReply ephemeral olmaz', async () => {
  const { ctx } = makeCtx();
  const command = makeCommand({
    ephemeral: true,
    execute: async (interaction) => {
      await respond(interaction, { content: 'e' });
    },
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'cmd' });
  await handler(f.interaction);
  assert.equal(f.deferredReplies.length, 1);
  assert.equal(f.deferredReplies[0].flags, MessageFlags.Ephemeral);
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].content, 'e');
  assert.equal('flags' in f.edits[0], false);
});

test('DM etkileşimi guildId null ile guildOnly ephemeral hata verir', async () => {
  const { ctx, settingsCalls } = makeCtx();
  let executed = false;
  const command = makeCommand({
    dj: true,
    execute: async () => {
      executed = true;
    },
  });
  const handler = makeHandler(new Map([['dj', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'dj', guildId: null });
  await handler(f.interaction);
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.replies[0]), text.errors.guildOnly);
  assert.equal(executed, false);
  assert.equal(settingsCalls.length, 0);
});

test('DM etkileşimi member null ile guildOnly ephemeral hata verir', async () => {
  const { ctx } = makeCtx();
  const command = makeCommand({ execute: async () => {} });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'cmd', member: null });
  await handler(f.interaction);
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.replies[0]), text.errors.guildOnly);
});

test('UserError kullanıcı mesajı embed döner, logger.error çağrılmaz', async () => {
  const { ctx, loggerCalls } = makeCtx();
  const command = makeCommand({
    execute: async () => {
      throw new UserError('Kullanıcı hatası');
    },
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'cmd' });
  await handler(f.interaction);
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.replies[0]), 'Kullanıcı hatası');
  assert.equal(loggerCalls.length, 0);
});

test('replied durumunda UserError embedi followUp ile ephemeral kalır', async () => {
  const { ctx } = makeCtx();
  const command = makeCommand({
    execute: async () => {
      throw new UserError('Kullanıcı hatası');
    },
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'cmd', replied: true });
  await handler(f.interaction);
  assert.equal(f.followUps.length, 1);
  assert.equal(f.followUps[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.followUps[0]), 'Kullanıcı hatası');
});

test('defer sonrası UserError editReply kullanır, ephemeral flag koymaz', async () => {
  const { ctx } = makeCtx();
  const command = makeCommand({
    defer: true,
    execute: async () => {
      throw new UserError('Beklenen');
    },
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'cmd' });
  await handler(f.interaction);
  assert.equal(f.deferredReplies.length, 1);
  assert.equal(f.edits.length, 1);
  assert.equal(replyEmbedDescription(f.edits[0]), 'Beklenen');
  assert.equal('flags' in f.edits[0], false);
});

test('deferUpdate sonrası UserError: editReply yerine ephemeral followUp kullanılır', async () => {
  const { ctx } = makeCtx();
  const component = {
    customId: 'music:toggle',
    execute: async (interaction) => {
      await interaction.deferUpdate();
      throw new UserError('Kullanıcı hatası');
    },
  };
  const handler = makeHandler(new Map(), [component], ctx);
  const f = makeInteraction({ type: 'button', customId: 'music:toggle' });
  await handler(f.interaction);
  assert.equal(f.updates.length, 1);
  assert.equal(f.edits.length, 0);
  assert.equal(f.followUps.length, 1);
  assert.equal(f.followUps[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.followUps[0]), 'Kullanıcı hatası');
});

test('deferUpdate sonrası beklenmeyen hata: editReply yok, ephemeral followUp generic + logger.error', async () => {
  const { ctx, loggerCalls } = makeCtx();
  const component = {
    match: /^music:/,
    execute: async (interaction) => {
      await interaction.deferUpdate();
      throw new Error('boom');
    },
  };
  const handler = makeHandler(new Map(), [component], ctx);
  const f = makeInteraction({ type: 'button', customId: 'music:toggle' });
  await handler(f.interaction);
  assert.equal(f.updates.length, 1);
  assert.equal(f.edits.length, 0);
  assert.equal(f.followUps.length, 1);
  assert.equal(f.followUps[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.followUps[0]), text.errors.generic);
  assert.equal(loggerCalls.length, 1);
  assert.ok(loggerCalls[0].err instanceof Error);
  assert.equal(loggerCalls[0].customId, 'music:toggle');
});

test('defer edilmemiş buton hata: ephemeral reply, followUp/editReply yok', async () => {
  const { ctx } = makeCtx();
  const component = {
    customId: 'music:toggle',
    execute: async () => {
      throw new UserError('Hata');
    },
  };
  const handler = makeHandler(new Map(), [component], ctx);
  const f = makeInteraction({ type: 'button', customId: 'music:toggle' });
  await handler(f.interaction);
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(f.followUps.length, 0);
  assert.equal(f.edits.length, 0);
});

test('deferred buton hatasında followUp da reddedilirse handleInteraction reject etmez, logger.warn çağırır', async () => {
  const { ctx } = makeCtx();
  const warns = [];
  ctx.logger = { ...ctx.logger, warn: (...args) => warns.push(args) };
  const component = {
    customId: 'music:toggle',
    execute: async (interaction) => {
      await interaction.deferUpdate();
      throw new UserError('Hata');
    },
  };
  const handler = createInteractionHandler({
    commands: new Map(),
    components: [component],
    ctx,
    logger: ctx.logger,
  });
  const f = makeInteraction({ type: 'button', customId: 'music:toggle' });
  f.interaction.followUp = async () => {
    throw new Error('followUp failed');
  };
  await assert.doesNotReject(() => handler(f.interaction));
  assert.equal(warns.length, 1);
  assert.equal(warns[0][1], 'Hata yanıtı gönderilemedi');
});

test('beklenmeyen hata logger.error çağrılır, kullanıcı generic mesaj görür', async () => {
  const { ctx, loggerCalls } = makeCtx();
  const command = makeCommand({
    execute: async () => {
      throw new Error('boom');
    },
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'cmd' });
  await handler(f.interaction);
  assert.equal(loggerCalls.length, 1);
  const logged = loggerCalls[0];
  assert.ok(logged.err instanceof Error);
  assert.equal(logged.commandName, 'cmd');
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.replies[0]), text.errors.generic);
});

test('UserError yanıtı gönderilemezse handleInteraction reject etmez, logger.warn çağırır', async () => {
  const { ctx } = makeCtx();
  const warns = [];
  ctx.logger = { ...ctx.logger, warn: (...args) => warns.push(args) };
  const command = makeCommand({
    execute: async () => {
      throw new UserError('Kullanıcı hatası');
    },
  });
  const handler = createInteractionHandler({
    commands: new Map([['cmd', command]]),
    components: [],
    ctx,
    logger: ctx.logger,
  });
  const f = makeInteraction({ commandName: 'cmd' });
  f.interaction.reply = async () => {
    throw new Error('reply failed');
  };
  await assert.doesNotReject(() => handler(f.interaction));
  assert.equal(warns.length, 1);
  assert.equal(warns[0][1], 'Hata yanıtı gönderilemedi');
  assert.ok(warns[0][0].err instanceof Error);
});

test('generic hata yanıtı editReply reddetse de handleInteraction reject etmez, logger.warn çağırır', async () => {
  const { ctx, loggerCalls } = makeCtx();
  const warns = [];
  ctx.logger = { ...ctx.logger, warn: (...args) => warns.push(args) };
  const command = makeCommand({
    execute: async () => {
      throw new Error('boom');
    },
  });
  const handler = createInteractionHandler({
    commands: new Map([['cmd', command]]),
    components: [],
    ctx,
    logger: ctx.logger,
  });
  const f = makeInteraction({ commandName: 'cmd', deferred: true });
  f.interaction.editReply = async () => {
    throw new Error('edit failed');
  };
  await assert.doesNotReject(() => handler(f.interaction));
  assert.equal(loggerCalls.length, 1);
  assert.equal(warns.length, 1);
  assert.equal(warns[0][1], 'Hata yanıtı gönderilemedi');
  assert.ok(warns[0][0].err instanceof Error);
});

test('logger.warn yoksa hata yanıtı loglarken logger.error fallback kullanılır', async () => {
  const { ctx, loggerCalls } = makeCtx();
  const errors = [];
  const logger = {
    error(arg) {
      loggerCalls.push(arg);
      if (arg?.err?.message === 'reply failed') {
        errors.push(arg);
      }
    },
  };
  const command = makeCommand({
    execute: async () => {
      throw new UserError('Kullanıcı hatası');
    },
  });
  const handler = createInteractionHandler({
    commands: new Map([['cmd', command]]),
    components: [],
    ctx,
    logger,
  });
  const f = makeInteraction({ commandName: 'cmd' });
  f.interaction.reply = async () => {
    throw new Error('reply failed');
  };
  await assert.doesNotReject(() => handler(f.interaction));
  assert.equal(errors.length, 1);
  assert.equal(loggerCalls.length, 1);
});

test('dj:true, DJ rolü tanımlı ama üyede yoksa PermissionError djOnly', async () => {
  const { ctx, settingsStore } = makeCtx();
  settingsStore.set('guild-1', { djRoleId: 'role-1' });
  let executed = false;
  const command = makeCommand({
    dj: true,
    execute: async () => {
      executed = true;
    },
  });
  const handler = makeHandler(new Map([['dj', command]]), [], ctx);
  const f = makeInteraction({
    commandName: 'dj',
    member: { permissions: { has: () => false }, roles: { cache: { has: () => false } } },
  });
  await handler(f.interaction);
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.replies[0]), text.errors.djOnly);
  assert.equal(executed, false);
});

test('dj:true, djRoleId null ise serbest', async () => {
  const { ctx } = makeCtx();
  let executed = false;
  const command = makeCommand({
    dj: true,
    execute: async () => {
      executed = true;
    },
  });
  const handler = makeHandler(new Map([['dj', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'dj' });
  await handler(f.interaction);
  assert.equal(executed, true);
});

test('userPermissions isteyen komut yetkisiz üyede PermissionError forbidden', async () => {
  const { ctx } = makeCtx();
  const command = makeCommand({
    userPermissions: [PermissionFlagsBits.ManageGuild],
    execute: async () => {},
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ commandName: 'cmd', permissions: () => false });
  await handler(f.interaction);
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.replies[0]), text.errors.forbidden);
});

test('userPermissions isteyen komut yetkili üyede execute çağırır', async () => {
  const { ctx } = makeCtx();
  let executed = false;
  const command = makeCommand({
    userPermissions: [PermissionFlagsBits.ManageGuild],
    execute: async () => {
      executed = true;
    },
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({
    commandName: 'cmd',
    permissions: (bit) => bit === PermissionFlagsBits.ManageGuild,
  });
  await handler(f.interaction);
  assert.equal(executed, true);
});

test('autocomplete: komut autocomplete yoksa respond([])', async () => {
  const { ctx } = makeCtx();
  const command = makeCommand({});
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ type: 'autocomplete', commandName: 'cmd' });
  await handler(f.interaction);
  assert.equal(f.autocomplete.length, 1);
  assert.deepEqual(f.autocomplete[0], []);
});

test('autocomplete: komut autocomplete çağırır', async () => {
  const { ctx } = makeCtx();
  const command = makeCommand({
    autocomplete: async (interaction) => {
      await interaction.respond([{ name: 'a', value: 'a' }]);
    },
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ type: 'autocomplete', commandName: 'cmd' });
  await handler(f.interaction);
  assert.deepEqual(f.autocomplete[0], [{ name: 'a', value: 'a' }]);
});

test('autocomplete: hata olursa respond([])', async () => {
  const { ctx } = makeCtx();
  const command = makeCommand({
    autocomplete: async () => {
      throw new Error('x');
    },
  });
  const handler = makeHandler(new Map([['cmd', command]]), [], ctx);
  const f = makeInteraction({ type: 'autocomplete', commandName: 'cmd' });
  await handler(f.interaction);
  assert.equal(f.autocomplete.length, 1);
  assert.deepEqual(f.autocomplete[0], []);
});

test('bilinmeyen buton ephemeral embed döner', async () => {
  const { ctx } = makeCtx();
  const handler = makeHandler(new Map(), [], ctx);
  const f = makeInteraction({ type: 'button', customId: 'unknown' });
  await handler(f.interaction);
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(replyEmbedDescription(f.replies[0]), text.errors.notFound);
});

test('bilinen buton execute çağırır', async () => {
  const { ctx } = makeCtx();
  let executed = false;
  const component = {
    customId: 'music:play',
    execute: async () => {
      executed = true;
    },
  };
  const handler = makeHandler(new Map(), [component], ctx);
  const f = makeInteraction({ type: 'button', customId: 'music:play' });
  await handler(f.interaction);
  assert.equal(executed, true);
});

test('regex bileşen customId ile eşleşir', async () => {
  const { ctx } = makeCtx();
  let executed = false;
  const component = {
    match: /^queue:\d+$/,
    execute: async () => {
      executed = true;
    },
  };
  const handler = makeHandler(new Map(), [component], ctx);
  const f = makeInteraction({ type: 'select', customId: 'queue:2' });
  await handler(f.interaction);
  assert.equal(executed, true);
});

test('canControl ve assertCanControl', () => {
  const memberNone = { permissions: { has: () => false }, roles: { cache: { has: () => false } } };
  assert.equal(canControl(memberNone, { djRoleId: null }), true);
  assert.equal(canControl(memberNone, {}), true);
  assert.equal(canControl(memberNone, { djRoleId: 'role-1' }), false);
  const memberManage = { permissions: { has: (p) => p === PermissionFlagsBits.ManageGuild } };
  assert.equal(canControl(memberManage, { djRoleId: 'role-1' }), true);
  const memberRole = { roles: { cache: { has: (id) => id === 'role-1' } } };
  assert.equal(canControl(memberRole, { djRoleId: 'role-1' }), true);
  assert.throws(
    () => assertCanControl(memberNone, { djRoleId: 'role-1' }, text),
    (err) => {
      assert.ok(err instanceof PermissionError);
      assert.equal(err.message, text.errors.djOnly);
      return true;
    },
  );
  assert.doesNotThrow(() => assertCanControl(memberNone, { djRoleId: null }, text));
});

test('deployCommands guild route ve body döner', async () => {
  const calls = [];
  const rest = {
    put: async (route, options) => {
      calls.push({ route, options });
    },
  };
  const data = {
    name: 'ping',
    description: 'p',
    toJSON: () => ({ name: 'ping', description: 'p' }),
  };
  const commands = new Map([['ping', { data }]]);
  const count = await deployCommands({
    rest,
    clientId: 'client-1',
    commands,
    devGuildId: 'guild-9',
  });
  assert.equal(count, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].route, Routes.applicationGuildCommands('client-1', 'guild-9'));
  assert.equal(calls[0].options.body.length, 1);
  assert.equal(calls[0].options.body[0].name, 'ping');
});

test('deployCommands global route döner', async () => {
  const calls = [];
  const rest = {
    put: async (route, options) => {
      calls.push({ route, options });
    },
  };
  const data = {
    name: 'ping',
    description: 'p',
    toJSON: () => ({ name: 'ping', description: 'p' }),
  };
  const commands = new Map([['ping', { data }]]);
  const count = await deployCommands({ rest, clientId: 'client-1', commands, devGuildId: null });
  assert.equal(count, 1);
  assert.equal(calls[0].route, Routes.applicationCommands('client-1'));
  assert.equal(calls[0].options.body.length, 1);
});

test('scripts/deploy-commands.js import edilebilir', async () => {
  const scriptUrl = new URL('../scripts/deploy-commands.js', import.meta.url).href;
  await import(scriptUrl);
});

test('scripts/deploy-commands.js komut dizinini cwd yerine modül konumundan çözer', () => {
  const source = readFileSync(new URL('../scripts/deploy-commands.js', import.meta.url), 'utf8');
  assert.match(source, /import\s*\{\s*fileURLToPath,\s*pathToFileURL\s*\}\s*from\s*'node:url'/);
  assert.match(source, /fileURLToPath\(new URL\('\.\.\/src\/commands',\s*import\.meta\.url\)\)/);
  assert.doesNotMatch(source, /loadCommands\(\s*['"]src\/commands['"]\s*\)/);
  assert.match(source, /loadCommands\(COMMANDS_DIR\)/);
});
