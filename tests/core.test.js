import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import { respond } from '../src/core/respond.js';
import { createEmbed, COLORS } from '../src/ui/embeds.js';
import { BRAND } from '../src/config/constants.js';
import { makeInteraction } from './helpers/fakeInteraction.js';
import {
  UserError,
  ValidationError,
  PermissionError,
  VoiceError,
  QueueEmptyError,
  NotFoundError,
  LavalinkUnavailableError,
} from '../src/core/errors.js';
import { createLogger } from '../src/core/logger.js';
import { text } from '../src/ui/text.js';

const REQUIRED_ERROR_KEYS = [
  'generic',
  'djOnly',
  'nothingPlaying',
  'notInVoice',
  'wrongVoiceChannel',
  'stageChannel',
  'joinFailed',
  'noResults',
  'lavalinkUnavailable',
  'notSeekable',
  'invalidVolume',
  'invalidPosition',
  'invalidDuration',
  'emptyQuery',
  'invalidUrl',
  'queueEmpty',
  'playlistName',
  'playlistTrack',
  'playlistLimit',
  'playlistNotFound',
  'slowDown',
  'forbidden',
  'guildOnly',
  'notFound',
  'onlyOwner',
  'invalidLoop',
  'invalidFilter',
  'loadFailed',
  'playbackFailed',
];

function makeSink() {
  const calls = [];
  const sink = {
    debug: (...args) => calls.push({ level: 'debug', args }),
    info: (...args) => calls.push({ level: 'info', args }),
    warn: (...args) => calls.push({ level: 'warn', args }),
    error: (...args) => calls.push({ level: 'error', args }),
  };
  return { sink, calls };
}

test('embed footer, kısaltma ve alan sınırları', () => {
  const json = createEmbed({
    title: 'x'.repeat(300),
    description: 'y'.repeat(5000),
    footer: 'test',
    fields: [{ name: 'n'.repeat(300), value: '' }],
  }).toJSON();
  assert.equal(json.title.length, 256);
  assert.equal(json.description.length, 4096);
  assert.equal(json.footer.text, 'test • Wasty Music');
  assert.equal(json.fields[0].value, '—');
  assert.equal(createEmbed({}).toJSON().footer.text, 'Wasty Music');
});

test('createEmbed marka sabitini kullanır ve footer 2048 karaktere kırpılır', () => {
  assert.equal(createEmbed({}).toJSON().footer.text, BRAND);
  assert.equal(createEmbed({ footer: 'kısa' }).toJSON().footer.text, `kısa • ${BRAND}`);
  const longFooter = 'x'.repeat(2500);
  const json = createEmbed({ footer: longFooter }).toJSON();
  assert.equal(json.footer.text.length, 2048);
  assert.equal(json.footer.text, 'x'.repeat(2048));
});

test('respond akışı reply → editReply → followUp', async () => {
  const a = makeInteraction();
  await respond(a.interaction, { content: '1' });
  assert.equal(a.replies.length, 1);
  const b = makeInteraction({ deferred: true });
  await respond(b.interaction, { content: '2' });
  assert.equal(b.edits.length, 1);
  const c = makeInteraction({ replied: true });
  await respond(c.interaction, { content: '3' });
  assert.equal(c.followUps.length, 1);
});

test('respond ephemeral payload flags dönüşü', async () => {
  const d = makeInteraction();
  await respond(d.interaction, { content: 'ephem', ephemeral: true });
  assert.equal(d.replies.length, 1);
  assert.equal(d.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal('ephemeral' in d.replies[0], false);
  const e = makeInteraction();
  await respond(e.interaction, { content: 'plain' });
  assert.deepEqual(e.replies[0], { content: 'plain' });
});

test('respond ephemeral:false payload flags eklemez', async () => {
  const d = makeInteraction();
  await respond(d.interaction, { content: 'x', ephemeral: false });
  assert.equal(d.replies.length, 1);
  assert.deepEqual(d.replies[0], { content: 'x' });
});

test('hata sınıfları', () => {
  const cases = [
    [UserError, 'USER_ERROR'],
    [ValidationError, 'VALIDATION'],
    [PermissionError, 'PERMISSION'],
    [VoiceError, 'VOICE'],
    [QueueEmptyError, 'QUEUE_EMPTY'],
    [NotFoundError, 'NOT_FOUND'],
    [LavalinkUnavailableError, 'LAVALINK_UNAVAILABLE'],
  ];
  for (const [Cls, code] of cases) {
    const err = new Cls('mesaj');
    assert.ok(err instanceof Error);
    assert.ok(err instanceof UserError);
    assert.equal(err.name, Cls.name);
    assert.equal(err.code, code);
  }
});

test('logger seviye filtreleme, sink ve child binding', () => {
  const { sink, calls } = makeSink();
  const logger = createLogger({ level: 'info', sink });
  logger.debug('görünmez');
  logger.info('bilgi');
  logger.warn('uyarı');
  logger.error('hata');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].level, 'info');
  assert.match(calls[0].args[0], /^\[\d{4}-\d{2}-\d{2}T/);
  assert.ok(calls[0].args[0].endsWith('[info] bilgi'));
  assert.equal(calls[1].level, 'warn');
  assert.ok(calls[1].args[0].endsWith('[warn] uyarı'));
  const err = new Error('boom');
  logger.error(err);
  assert.equal(calls[2].level, 'error');
  assert.equal(calls[3].args[1], err);
  assert.ok(calls[3].args[0].endsWith('[error] boom'));
  const child = logger.child({ service: 'queue' });
  child.info('görev');
  assert.equal(calls[4].level, 'info');
  assert.ok(calls[4].args[0].includes('service=queue'));
  assert.ok(calls[4].args[0].endsWith('görev'));
});

test('logger debug seviye', () => {
  const { sink, calls } = makeSink();
  const logger = createLogger({ level: 'debug', sink });
  logger.debug('kdebug');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].level, 'debug');
});

test('text ağacı', () => {
  assert.equal(text.brand, 'Wasty Music');
  for (const key of REQUIRED_ERROR_KEYS) {
    assert.ok(text.errors[key], `text.errors.${key} eksik`);
  }
  for (const key of ['error', 'success', 'info']) {
    assert.ok(text.common[key], `text.common.${key} eksik`);
  }
});

test('COLORS ve embed alan sınırı', () => {
  assert.equal(COLORS.primary, 0x5865f2);
  assert.equal(COLORS.success, 0x57f287);
  assert.equal(COLORS.warning, 0xfaa61a);
  assert.equal(COLORS.danger, 0xed4245);
  assert.equal(COLORS.info, 0x3498db);
  assert.equal(COLORS.neutral, 0x99aab5);
  const json = createEmbed({
    fields: [{ name: 'n'.repeat(300), value: 'v'.repeat(2000) }],
  }).toJSON();
  assert.equal(json.fields[0].name.length, 256);
  assert.equal(json.fields[0].value.length, 1024);
  const many = createEmbed({
    fields: Array.from({ length: 30 }, (_, i) => ({ name: `f${i}`, value: 'v' })),
  }).toJSON();
  assert.equal(many.fields.length, 25);
  const colored = createEmbed({ color: 'success' }).toJSON();
  assert.equal(colored.color, COLORS.success);
});

test('fakeInteraction şablon alanları', () => {
  const f = makeInteraction({
    userId: 'u1',
    channel: { id: 'c1' },
    member: { voice: { channel: 'v1' } },
  });
  assert.equal(f.interaction.user.id, 'u1');
  assert.equal(f.interaction.channelId, 'c1');
  assert.equal(f.interaction.client.ws.ping, 0);
  assert.equal(f.interaction.client.uptime, 0);
  assert.equal(f.interaction.member.voice.channel, 'v1');
  assert.equal(f.interaction.guild.members.me.id, 'bot-user');
  assert.equal(f.interaction.message.id, 'msg-1');
  assert.equal(f.interaction.options.getString('query'), null);
});

test('fakeInteraction options getterları', () => {
  const f = makeInteraction({ options: { query: 'x', volume: 5, dj: true } });
  assert.equal(f.interaction.options.getString('query'), 'x');
  assert.equal(f.interaction.options.getInteger('volume'), 5);
  assert.equal(f.interaction.options.getBoolean('dj'), true);
  assert.equal(f.interaction.options.getUser('none'), null);
});

test('fakeInteraction is* metodları', () => {
  const cmd = makeInteraction({ commandName: 'play' });
  assert.equal(cmd.interaction.isChatInputCommand(), true);
  assert.equal(cmd.interaction.isButton(), false);
  const btn = makeInteraction({ customId: 'b1' });
  assert.equal(btn.interaction.isButton(), true);
});

test('fakeInteraction focused parametresi', () => {
  const f = makeInteraction({ focused: 'que' });
  assert.equal(f.interaction.options.getFocused(), 'que');
});

test('fakeInteraction type bazitmetleri', () => {
  const ac = makeInteraction({ type: 'autocomplete', commandName: 'play' });
  assert.equal(ac.interaction.isAutocomplete(), true);
  assert.equal(ac.interaction.isChatInputCommand(), false);
  const md = makeInteraction({ type: 'modal', customId: 'modal-1' });
  assert.equal(md.interaction.isModalSubmit(), true);
  assert.equal(md.interaction.isButton(), false);
  const se = makeInteraction({ type: 'select', customId: 'sel-1' });
  assert.equal(se.interaction.isAnySelectMenu(), true);
  assert.equal(se.interaction.isButton(), false);
  const cmd = makeInteraction({ commandName: 'play' });
  assert.equal(cmd.interaction.isChatInputCommand(), true);
  assert.equal(cmd.interaction.isAutocomplete(), false);
});

test('fakeInteraction recorder ve durum bayrakları', async () => {
  const f = makeInteraction();
  await f.interaction.reply({ content: '1' });
  assert.equal(f.replies.length, 1);
  assert.equal(f.interaction.replied, true);
  const g = makeInteraction();
  await g.interaction.deferReply();
  assert.equal(g.deferredReplies.length, 1);
  assert.equal(g.interaction.deferred, true);
  const h = makeInteraction();
  await h.interaction.deferUpdate();
  assert.equal(h.updates.length, 1);
  assert.equal(h.interaction.deferred, true);
  const i = makeInteraction();
  await i.interaction.update({ content: 'u' });
  assert.equal(i.updates.length, 1);
  assert.equal(i.interaction.replied, true);
  const j = makeInteraction();
  await j.interaction.respond([]);
  assert.equal(j.autocomplete.length, 1);
});

test('fakeInteraction memberPermissions.has', () => {
  const f = makeInteraction({ permissions: (perm) => perm === 'ManageGuild' });
  assert.equal(f.interaction.memberPermissions.has('ManageGuild'), true);
  assert.equal(f.interaction.memberPermissions.has('SendMessages'), false);
});
