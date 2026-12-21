import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import { makeInteraction } from './helpers/fakeInteraction.js';
import { createClickGuard } from '../src/utils/clickGuard.js';
import { text } from '../src/ui/text.js';
import musicControls from '../src/components/musicControls.js';
import musicFilter from '../src/components/musicFilter.js';
import queuePager from '../src/components/queuePager.js';
import { loadComponents, findComponent } from '../src/handlers/componentHandler.js';
import { createInteractionHandler } from '../src/handlers/interactionRouter.js';
import { PermissionError, VoiceError, QueueEmptyError, UserError } from '../src/core/errors.js';

function createSnapshot(overrides = {}) {
  return {
    connected: true,
    voiceChannelId: 'v1',
    current: { title: 'Song', author: 'Artist', duration: 60000, isStream: false },
    upcoming: [{ title: 'Next', author: 'A', duration: 60000 }],
    loop: 'off',
    volume: 80,
    filter: 'off',
    paused: false,
    position: 0,
    ping: null,
    queueSize: 1,
    ...overrides,
  };
}

function createMusicStub({ skipToNull = false } = {}) {
  const calls = {
    pause: [],
    resume: [],
    skip: [],
    stop: [],
    shuffle: [],
    setLoop: [],
    setVolume: [],
    setFilter: [],
  };
  let snapshot = createSnapshot();
  const music = {
    getSnapshot: () => snapshot,
    pause: async (guildId) => {
      calls.pause.push(guildId);
      snapshot = { ...snapshot, paused: true };
    },
    resume: async (guildId) => {
      calls.resume.push(guildId);
      snapshot = { ...snapshot, paused: false };
    },
    skip: async (guildId, amount) => {
      calls.skip.push([guildId, amount]);
      snapshot = skipToNull
        ? { ...createSnapshot(), connected: false, current: null }
        : createSnapshot();
    },
    stop: async (guildId) => {
      calls.stop.push(guildId);
      snapshot = { ...createSnapshot(), connected: false, current: null };
    },
    shuffle: async (guildId) => {
      calls.shuffle.push(guildId);
    },
    setLoop: async (guildId, mode) => {
      calls.setLoop.push([guildId, mode]);
      snapshot = { ...snapshot, loop: mode };
    },
    setVolume: async (guildId, level) => {
      calls.setVolume.push([guildId, level]);
      snapshot = { ...snapshot, volume: level };
    },
    setFilter: async (guildId, name) => {
      calls.setFilter.push([guildId, name]);
      snapshot = { ...snapshot, filter: name };
    },
  };
  return {
    music,
    calls,
    setSnapshot: (next) => {
      snapshot = next;
    },
  };
}

function createCtx({ music, settings, clickGuard } = {}) {
  return {
    music: music ?? createMusicStub().music,
    settings: settings ?? { get: () => ({ djRoleId: null }) },
    clickGuard: clickGuard ?? createClickGuard(),
    text,
    logger: { warn: () => {} },
  };
}

function makeButtonInteraction(customId, { messageId = 'm1', member } = {}) {
  return makeInteraction({
    type: 'button',
    customId,
    message: { id: messageId },
    member,
  });
}

const ALLOWED_MEMBER = { voice: { channel: { id: 'v1' } } };

test('musicControls toggle: pause çağrılır, now playing kartı editlenir', async () => {
  const stub = createMusicStub();
  const f = makeButtonInteraction('music:toggle', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f.interaction, ctx);
  assert.equal(stub.calls.pause.length, 1);
  assert.equal(stub.calls.pause[0], f.interaction.guildId);
  assert.equal(f.edits.length, 1);
  const edit = f.edits[0];
  assert.equal(edit.embeds.length, 1);
  assert.equal(edit.embeds[0].toJSON().title, 'Song');
  assert.equal(edit.components.length, 3);
  const row = edit.components[0].toJSON();
  assert.equal(row.components.length, 5);
  assert.equal(row.components[0].custom_id, 'music:toggle');
});

test('musicControls toggle: paused ise resume çağrılır', async () => {
  const stub = createMusicStub();
  stub.setSnapshot(createSnapshot({ paused: true }));
  const f = makeButtonInteraction('music:toggle', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f.interaction, ctx);
  assert.equal(stub.calls.resume.length, 1);
  assert.equal(stub.calls.resume[0], f.interaction.guildId);
});

test('musicControls loop: off→track', async () => {
  const stub = createMusicStub();
  const f = makeButtonInteraction('music:loop', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f.interaction, ctx);
  assert.deepEqual(stub.calls.setLoop, [[f.interaction.guildId, 'track']]);
});

test('musicControls loop: track→queue', async () => {
  const stub = createMusicStub();
  stub.setSnapshot(createSnapshot({ loop: 'track' }));
  const f = makeButtonInteraction('music:loop', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f.interaction, ctx);
  assert.deepEqual(stub.calls.setLoop, [[f.interaction.guildId, 'queue']]);
});

test('musicControls skip: yeni parça varsa eski mesaj butonları kapatılır', async () => {
  const stub = createMusicStub();
  const f = makeButtonInteraction('music:skip', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f.interaction, ctx);
  assert.deepEqual(stub.calls.skip, [[f.interaction.guildId, 1]]);
  assert.equal(f.edits.length, 1);
  assert.deepEqual(f.edits[0].components, []);
  assert.equal(f.edits[0].embeds, undefined);
});

test('musicControls skip: kuyruk bittişse stopped embed + boş bileşen', async () => {
  const stub = createMusicStub({ skipToNull: true });
  const f = makeButtonInteraction('music:skip', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f.interaction, ctx);
  assert.deepEqual(stub.calls.skip, [[f.interaction.guildId, 1]]);
  assert.equal(f.edits.length, 1);
  const edit = f.edits[0];
  assert.equal(edit.embeds.length, 1);
  assert.equal(edit.embeds[0].toJSON().description, text.music.stopped);
  assert.deepEqual(edit.components, []);
});

test('musicControls stop: stopped embed + boş bileşen', async () => {
  const stub = createMusicStub();
  const f = makeButtonInteraction('music:stop', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f.interaction, ctx);
  assert.equal(stub.calls.stop.length, 1);
  assert.equal(f.edits.length, 1);
  const edit = f.edits[0];
  assert.equal(edit.embeds.length, 1);
  assert.equal(edit.embeds[0].toJSON().description, text.music.stopped);
  assert.deepEqual(edit.components, []);
});

test('musicControls shuffle: servis çağrılır, kart yenilenir', async () => {
  const stub = createMusicStub();
  const f = makeButtonInteraction('music:shuffle', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f.interaction, ctx);
  assert.equal(stub.calls.shuffle.length, 1);
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].embeds.length, 1);
  assert.equal(f.edits[0].components.length, 3);
});

test('musicControls: deferUpdate sonrası servis hata fırlatırsa editReply yok', async () => {
  const stub = createMusicStub();
  stub.music.pause = async () => {
    throw new Error('service boom');
  };
  const f = makeButtonInteraction('music:toggle', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await assert.rejects(musicControls.execute(f.interaction, ctx), /service boom/);
  assert.equal(f.updates.length, 1);
  assert.equal(f.edits.length, 0);
  assert.equal(f.followUps.length, 0);
});

test('musicControls + router: servis hatasında kart editlenmez, ephemeral followUp gönderilir', async () => {
  const stub = createMusicStub();
  stub.music.pause = async (guildId) => {
    stub.calls.pause.push(guildId);
    throw new Error('service boom');
  };
  const f = makeButtonInteraction('music:toggle', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  const handler = createInteractionHandler({
    commands: new Map(),
    components: [musicControls],
    ctx,
    logger: ctx.logger,
  });
  await handler(f.interaction);
  assert.equal(stub.calls.pause.length, 1);
  assert.equal(f.updates.length, 1);
  assert.equal(f.edits.length, 0);
  assert.equal(f.followUps.length, 1);
  assert.equal(f.followUps[0].flags, MessageFlags.Ephemeral);
  assert.equal(f.followUps[0].embeds[0].toJSON().description, text.errors.generic);
});

test('musicControls + router: servis UserError fırlatırsa ephemeral followUp kullanıcı mesajını taşır', async () => {
  const stub = createMusicStub();
  stub.music.skip = async () => {
    throw new UserError('Parça atlanamadı.');
  };
  const f = makeButtonInteraction('music:skip', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  const handler = createInteractionHandler({
    commands: new Map(),
    components: [musicControls],
    ctx,
    logger: ctx.logger,
  });
  await handler(f.interaction);
  assert.equal(f.edits.length, 0);
  assert.equal(f.followUps.length, 1);
  assert.equal(f.followUps[0].flags, MessageFlags.Ephemeral);
  assert.equal(f.followUps[0].embeds[0].toJSON().description, 'Parça atlanamadı.');
});

test('musicControls DJ yoksa PermissionError, servis çağrılmaz', async () => {
  const stub = createMusicStub();
  const f = makeButtonInteraction('music:toggle', {
    member: { permissions: { has: () => false } },
  });
  const ctx = createCtx({ music: stub.music, settings: { get: () => ({ djRoleId: 'dj' }) } });
  await assert.rejects(musicControls.execute(f.interaction, ctx), PermissionError);
  assert.equal(stub.calls.pause.length, 0);
});

test('musicControls ses kanalında olmayan üye VoiceError(notInVoice)', async () => {
  const stub = createMusicStub();
  const f = makeButtonInteraction('music:toggle', { member: {} });
  const ctx = createCtx({ music: stub.music });
  await assert.rejects(musicControls.execute(f.interaction, ctx), VoiceError);
});

test('musicControls farklı ses kanalı VoiceError(wrongVoiceChannel)', async () => {
  const stub = createMusicStub();
  const f = makeButtonInteraction('music:toggle', { member: { voice: { channel: { id: 'v2' } } } });
  const ctx = createCtx({ music: stub.music });
  await assert.rejects(musicControls.execute(f.interaction, ctx), VoiceError);
});

test('musicControls bağlı state yoksa QueueEmptyError', async () => {
  const stub = createMusicStub();
  stub.setSnapshot(createSnapshot({ connected: false }));
  const f = makeButtonInteraction('music:toggle', { member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await assert.rejects(musicControls.execute(f.interaction, ctx), QueueEmptyError);
});

test('musicControls aynı messageId+customId ikinci kez: servis bir kez, yanıt Ephemeral slowDown', async () => {
  const stub = createMusicStub();
  const f1 = makeButtonInteraction('music:toggle', { messageId: 'm1', member: ALLOWED_MEMBER });
  const f2 = makeButtonInteraction('music:toggle', { messageId: 'm1', member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f1.interaction, ctx);
  await musicControls.execute(f2.interaction, ctx);
  assert.equal(stub.calls.pause.length, 1);
  assert.equal(f2.replies.length, 1);
  assert.equal(f2.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(f2.replies[0].embeds[0].toJSON().description, text.errors.slowDown);
});

test('musicControls aynı customId farklı messageId: guard bağımsız, servis iki kez', async () => {
  const stub = createMusicStub();
  const f1 = makeButtonInteraction('music:toggle', { messageId: 'm1', member: ALLOWED_MEMBER });
  const f2 = makeButtonInteraction('music:toggle', { messageId: 'm2', member: ALLOWED_MEMBER });
  const ctx = createCtx({ music: stub.music });
  await musicControls.execute(f1.interaction, ctx);
  await musicControls.execute(f2.interaction, ctx);
  assert.equal(stub.calls.pause.length, 1);
  assert.equal(stub.calls.resume.length, 1);
});

test('queuePager: queue:next:2 → update, hedef sayfa', async () => {
  const stub = createMusicStub();
  const upcoming = Array.from({ length: 12 }, (_, i) => ({
    title: `T${i}`,
    author: 'A',
    duration: 1000,
  }));
  stub.setSnapshot(createSnapshot({ current: null, upcoming }));
  const f = makeButtonInteraction('queue:next:2');
  const ctx = createCtx({ music: stub.music });
  await queuePager.execute(f.interaction, ctx);
  assert.equal(f.updates.length, 1);
  const payload = f.updates[0];
  assert.equal(payload.embeds.length, 1);
  const row = payload.components[0].toJSON();
  assert.deepEqual(
    row.components.map((component) => component.custom_id),
    ['queue:first:1', 'queue:prev:1', 'queue:refresh:2', 'queue:next:3', 'queue:last:2'],
  );
  assert.deepEqual(
    row.components.map((component) => component.disabled),
    [false, false, false, true, true],
  );
  const json = payload.embeds[0].toJSON();
  assert.ok(json.description.includes('`11`'));
  assert.ok(json.description.includes('T10'));
});

test('queuePager: bilinmeyen sayfa clamp edilir', async () => {
  const stub = createMusicStub();
  const upcoming = Array.from({ length: 5 }, (_, i) => ({
    title: `T${i}`,
    author: 'A',
    duration: 1000,
  }));
  stub.setSnapshot(createSnapshot({ current: null, upcoming }));
  const f = makeButtonInteraction('queue:next:99');
  const ctx = createCtx({ music: stub.music });
  await queuePager.execute(f.interaction, ctx);
  const payload = f.updates[0];
  const row = payload.components[0].toJSON();
  assert.deepEqual(
    row.components.map((component) => component.custom_id),
    ['queue:first:1', 'queue:prev:0', 'queue:refresh:1', 'queue:next:2', 'queue:last:1'],
  );
  assert.deepEqual(
    row.components.map((component) => component.disabled),
    [true, true, false, true, true],
  );
});

test('queuePager: first → 1, last → son sayfa, refresh → mevcut sayfa', async () => {
  const stub = createMusicStub();
  const upcoming = Array.from({ length: 12 }, (_, i) => ({
    title: `T${i}`,
    author: 'A',
    duration: 1000,
  }));
  stub.setSnapshot(createSnapshot({ current: null, upcoming }));
  const ctx = createCtx({ music: stub.music });

  const first = makeButtonInteraction('queue:first:2');
  await queuePager.execute(first.interaction, ctx);
  assert.ok(first.updates[0].embeds[0].toJSON().footer.text.includes('Sayfa 1 / 2'));

  const last = makeButtonInteraction('queue:last:1');
  await queuePager.execute(last.interaction, ctx);
  assert.ok(last.updates[0].embeds[0].toJSON().footer.text.includes('Sayfa 2 / 2'));

  const refresh = makeButtonInteraction('queue:refresh:2');
  await queuePager.execute(refresh.interaction, ctx);
  assert.ok(refresh.updates[0].embeds[0].toJSON().footer.text.includes('Sayfa 2 / 2'));
});

test('musicControls vol:down/up ses seviyesini 10 adım değiştirir ve sınırlara clamp eder', async () => {
  const stub = createMusicStub();
  const ctx = createCtx({ music: stub.music });
  const down = makeButtonInteraction('music:vol:down', {
    messageId: 'm-down',
    member: ALLOWED_MEMBER,
  });
  await musicControls.execute(down.interaction, ctx);
  assert.deepEqual(stub.calls.setVolume, [[down.interaction.guildId, 70]]);
  assert.equal(down.edits[0].components.length, 3);

  const up = makeButtonInteraction('music:vol:up', { messageId: 'm-up-1', member: ALLOWED_MEMBER });
  await musicControls.execute(up.interaction, ctx);
  assert.deepEqual(stub.calls.setVolume[1], [up.interaction.guildId, 80]);

  stub.setSnapshot(createSnapshot({ volume: 150 }));
  const high = makeButtonInteraction('music:vol:up', {
    messageId: 'm-up-2',
    member: ALLOWED_MEMBER,
  });
  await musicControls.execute(high.interaction, ctx);
  assert.deepEqual(stub.calls.setVolume[2], [high.interaction.guildId, 150]);

  stub.setSnapshot(createSnapshot({ volume: 0 }));
  const low = makeButtonInteraction('music:vol:down', {
    messageId: 'm-down-2',
    member: ALLOWED_MEMBER,
  });
  await musicControls.execute(low.interaction, ctx);
  assert.deepEqual(stub.calls.setVolume[3], [low.interaction.guildId, 0]);
});

test('musicFilter: seçilen filtre uygulanır, kart filtre satırıyla güncellenir', async () => {
  const stub = createMusicStub();
  const f = makeInteraction({
    type: 'select',
    customId: 'music:filter',
    values: ['nightcore'],
    member: ALLOWED_MEMBER,
    message: { id: 'm1' },
  });
  const ctx = createCtx({ music: stub.music });
  await musicFilter.execute(f.interaction, ctx);
  assert.deepEqual(stub.calls.setFilter, [[f.interaction.guildId, 'nightcore']]);
  assert.equal(f.updates.length, 1);
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].components.length, 3);
  const select = f.edits[0].components[2].toJSON().components[0];
  assert.equal(select.custom_id, 'music:filter');
  assert.equal(select.options.find((option) => option.default === true)?.value, 'nightcore');
});

test('musicFilter: DJ rolü yoksa PermissionError, servis çağrılmaz', async () => {
  const stub = createMusicStub();
  const f = makeInteraction({
    type: 'select',
    customId: 'music:filter',
    values: ['nightcore'],
    member: { permissions: { has: () => false } },
    message: { id: 'm1' },
  });
  const ctx = createCtx({ music: stub.music, settings: { get: () => ({ djRoleId: 'dj' }) } });
  await assert.rejects(musicFilter.execute(f.interaction, ctx), PermissionError);
  assert.deepEqual(stub.calls.setFilter, []);
});

test('musicFilter: parça yoksa QueueEmptyError, aynı tıklama ikinci kez slowDown', async () => {
  const idle = createMusicStub();
  idle.setSnapshot(createSnapshot({ connected: false, current: null }));
  const empty = makeInteraction({
    type: 'select',
    customId: 'music:filter',
    values: ['bassboost'],
    member: ALLOWED_MEMBER,
    message: { id: 'm-empty' },
  });
  await assert.rejects(
    musicFilter.execute(empty.interaction, createCtx({ music: idle.music })),
    QueueEmptyError,
  );
  assert.deepEqual(idle.calls.setFilter, []);

  const stub = createMusicStub();
  const ctx = createCtx({ music: stub.music });
  const first = makeInteraction({
    type: 'select',
    customId: 'music:filter',
    values: ['bassboost'],
    member: ALLOWED_MEMBER,
    message: { id: 'm-same' },
  });
  const second = makeInteraction({
    type: 'select',
    customId: 'music:filter',
    values: ['bassboost'],
    member: ALLOWED_MEMBER,
    message: { id: 'm-same' },
  });
  await musicFilter.execute(first.interaction, ctx);
  await musicFilter.execute(second.interaction, ctx);
  assert.equal(stub.calls.setFilter.length, 1);
  assert.equal(second.replies.length, 1);
  assert.equal(second.replies[0].flags, MessageFlags.Ephemeral);
});

test('loadComponents src/components → 4 bileşen, findComponent eşleşmeleri', async () => {
  const components = await loadComponents('src/components');
  assert.equal(components.length, 4);
  assert.ok(findComponent(components, 'music:toggle'));
  assert.ok(findComponent(components, 'music:skip'));
  assert.ok(findComponent(components, 'music:stop'));
  assert.ok(findComponent(components, 'music:loop'));
  assert.ok(findComponent(components, 'music:shuffle'));
  assert.ok(findComponent(components, 'music:vol:down'));
  assert.ok(findComponent(components, 'music:vol:up'));
  assert.ok(findComponent(components, 'music:filter'));
  assert.ok(findComponent(components, 'music:fav'));
  assert.ok(findComponent(components, 'queue:prev:1'));
  assert.ok(findComponent(components, 'queue:refresh:1'));
  assert.ok(findComponent(components, 'queue:first:1'));
  assert.ok(findComponent(components, 'queue:last:1'));
  assert.equal(findComponent(components, 'music:bogus'), null);
});
