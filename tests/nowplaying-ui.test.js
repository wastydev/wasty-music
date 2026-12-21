import test from 'node:test';
import assert from 'node:assert/strict';
import { createNowplayingUi } from '../src/integrations/nowplayingUi.js';
import { text } from '../src/ui/text.js';

function createFakeMessage() {
  const message = {
    id: 'msg-1',
    edits: [],
    edit: async function edit(payload) {
      this.edits.push(payload);
      return this;
    },
  };
  return message;
}

function createFakeChannel({ id, sendImpl } = {}) {
  const message = createFakeMessage();
  const channel = {
    id,
    isTextBased: () => true,
    sent: [],
    send: async function send(payload) {
      this.sent.push(payload);
      return message;
    },
    messages: {
      fetch: async (messageId) => (messageId === message.id ? message : null),
      cache: new Map([[message.id, message]]),
    },
  };
  if (sendImpl) {
    channel.send = sendImpl;
  }
  return { channel, message };
}

function createFakeClient(channelMap) {
  return {
    channels: {
      cache: new Map(channelMap),
      fetch: async (id) => channelMap.get(id) ?? null,
    },
  };
}

function createWarnLogger() {
  const calls = [];
  return {
    logger: { warn: (obj, message) => calls.push({ obj, message }) },
    calls,
  };
}

const TRACK = { title: 'Şarkı', author: 'Artist', duration: 60000 };

function createTimerFake() {
  const timers = [];
  const setTimer = (fn, ms) => {
    const timer = { fn, ms, cleared: false };
    timers.push(timer);
    return timer;
  };
  const clearTimer = (timer) => {
    if (timer) {
      timer.cleared = true;
    }
  };
  return { timers, setTimer, clearTimer };
}

function createEphemeralInteraction(id = 'ephemeral-1') {
  const edits = [];
  return {
    edits,
    interaction: {
      id,
      async editReply(payload) {
        edits.push(payload);
        return { id: 'ephemeral-msg-1' };
      },
    },
  };
}

function ephemeralSnapshot(overrides = {}) {
  return {
    connected: true,
    current: TRACK,
    paused: false,
    loop: 'off',
    filter: 'off',
    volume: 80,
    position: 0,
    upcoming: [],
    queueSize: 1,
    ...overrides,
  };
}
const SNAPSHOT = {
  paused: false,
  volume: 80,
  filter: 'off',
  loop: 'off',
  queueSize: 1,
  position: 0,
  upcoming: [],
};

test('nowplayingUi.show: kanala gönderilen embed + 5 buton', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const { logger, calls } = createWarnLogger();
  const ui = createNowplayingUi({ client, logger });
  const message = await ui.show({
    guildId: 'g1',
    channelId: 'chan-1',
    track: TRACK,
    snapshot: SNAPSHOT,
  });
  assert.ok(message);
  assert.equal(channel.sent.length, 1);
  const payload = channel.sent[0];
  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.embeds[0].toJSON().title, 'Şarkı');
  assert.equal(payload.components.length, 3);
  const row = payload.components[0].toJSON();
  assert.equal(row.components.length, 5);
  assert.deepEqual(
    row.components.map((c) => c.custom_id),
    ['music:toggle', 'music:skip', 'music:stop', 'music:loop', 'music:shuffle'],
  );
  const extra = payload.components[1].toJSON();
  assert.deepEqual(
    extra.components.map((c) => c.custom_id),
    ['music:vol:down', 'music:vol:up', 'music:fav'],
  );
  const select = payload.components[2].toJSON().components[0];
  assert.equal(select.custom_id, 'music:filter');
  assert.equal(select.options.length, 12);
  assert.equal(calls.length, 0);
});

test('nowplayingUi.show: ikinci show eski mesajı components ile editler', async () => {
  const { channel, message } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const ui = createNowplayingUi({ client, logger: { warn: () => {} } });
  await ui.show({ guildId: 'g1', channelId: 'chan-1', track: TRACK, snapshot: SNAPSHOT });
  await ui.show({ guildId: 'g1', channelId: 'chan-1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(message.edits.length, 1);
  assert.deepEqual(message.edits[0], { components: [] });
  assert.equal(channel.sent.length, 2);
});

test('nowplayingUi.refresh: kayıtlı mesajı yeni embed + butonlarla editler', async () => {
  const { channel, message } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const ui = createNowplayingUi({ client, logger: { warn: () => {} } });
  await ui.show({ guildId: 'g1', channelId: 'chan-1', track: TRACK, snapshot: SNAPSHOT });
  const edited = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.ok(edited);
  assert.equal(message.edits.length, 1);
  const payload = message.edits[0];
  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.components.length, 3);
  assert.equal(payload.components[0].toJSON().components.length, 5);
});

test('nowplayingUi.refresh: kayıt yoksa null', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const ui = createNowplayingUi({ client, logger: { warn: () => {} } });
  const result = await ui.refresh({ guildId: 'g-missing', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(result, null);
});

test('nowplayingUi.clear: mesajı components ile editler ve kayıt silinir', async () => {
  const { channel, message } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const ui = createNowplayingUi({ client, logger: { warn: () => {} } });
  await ui.show({ guildId: 'g1', channelId: 'chan-1', track: TRACK, snapshot: SNAPSHOT });
  await ui.clear({ guildId: 'g1' });
  assert.equal(message.edits.length, 1);
  assert.deepEqual(message.edits[0], { components: [] });
  const after = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(after, null);
});

test('nowplayingUi.show: send reddedilirse throw etmez, warn loglanır', async () => {
  const { channel } = createFakeChannel({
    id: 'chan-1',
    sendImpl: async () => {
      throw new Error('send failed');
    },
  });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const { logger, calls } = createWarnLogger();
  const ui = createNowplayingUi({ client, logger });
  const message = await ui.show({
    guildId: 'g1',
    channelId: 'chan-1',
    track: TRACK,
    snapshot: SNAPSHOT,
  });
  assert.equal(message, null);
  assert.equal(calls.length, 1);
});

test('nowplayingUi.show: kanal fetch reddedilirse throw etmez, warn loglanır', async () => {
  const client = {
    channels: {
      cache: new Map(),
      fetch: async () => {
        throw new Error('fetch failed');
      },
    },
  };
  const { logger, calls } = createWarnLogger();
  const ui = createNowplayingUi({ client, logger });
  const message = await ui.show({
    guildId: 'g1',
    channelId: 'chan-missing',
    track: TRACK,
    snapshot: SNAPSHOT,
  });
  assert.equal(message, null);
  assert.equal(calls.length, 1);
});

test('nowplayingUi.show: text kanalı değilse null döner', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  channel.isTextBased = () => false;
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const { logger, calls } = createWarnLogger();
  const ui = createNowplayingUi({ client, logger });
  const message = await ui.show({
    guildId: 'g1',
    channelId: 'chan-1',
    track: TRACK,
    snapshot: SNAPSHOT,
  });
  assert.equal(message, null);
  assert.equal(calls.length, 1);
});

test('nowplayingUi: text parametresi ile de çalışır', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const ui = createNowplayingUi({ client, logger: { warn: () => {} }, text });
  const message = await ui.show({
    guildId: 'g1',
    channelId: 'chan-1',
    track: TRACK,
    snapshot: SNAPSHOT,
  });
  assert.ok(message);
  assert.equal(channel.sent[0].embeds[0].toJSON().title, 'Şarkı');
});

function createBlockingEditChannel({ id }) {
  const message = {
    id: 'msg-1',
    edits: [],
    resolveEdit: null,
    edit(payload) {
      message.edits.push(payload);
      if (!message.resolveEdit) {
        return new Promise((resolve) => {
          message.resolveEdit = () => resolve(message);
        });
      }
      return Promise.resolve(message);
    },
  };
  const channel = {
    id,
    isTextBased: () => true,
    sent: [],
    send: async function send(payload) {
      this.sent.push(payload);
      return message;
    },
    messages: {
      fetch: async (messageId) => (messageId === message.id ? message : null),
      cache: new Map([[message.id, message]]),
    },
  };
  return { channel, message, resolveEdit: () => message.resolveEdit?.() };
}

test('nowplayingUi.clear: kayıt editMessage beklenmeden silinir, bu arada gelen refresh atlanır', async () => {
  const { channel, message } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const ui = createNowplayingUi({ client, logger: { warn: () => {} } });
  await ui.show({ guildId: 'g1', channelId: 'chan-1', track: TRACK, snapshot: SNAPSHOT });

  let clearDone = false;
  const clearPromise = ui.clear({ guildId: 'g1' }).then(() => {
    clearDone = true;
  });

  // clear editMessage'ı beklerken kayıt zaten silinmiş olmalı:
  // eski davranışta refresh kaydı bulur ve mesajı yeniden editlerdi.
  const during = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(during, null);

  await clearPromise;
  assert.ok(clearDone);
  assert.equal(message.edits.length, 1);
  assert.deepEqual(message.edits[0], { components: [] });
});

test('nowplayingUi.refresh: Unknown Message (10008) ise kayıt silinir', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  let fetchCalls = 0;
  channel.messages.fetch = async () => {
    fetchCalls += 1;
    const err = new Error('Unknown Message');
    err.code = 10008;
    throw err;
  };
  const { logger, calls } = createWarnLogger();
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const ui = createNowplayingUi({ client, logger });
  await ui.show({ guildId: 'g1', channelId: 'chan-1', track: TRACK, snapshot: SNAPSHOT });

  const first = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(first, null);
  assert.ok(calls.length >= 1);

  // Kayıt silindi: ikinci refresh mesaj fetch'ini hiç çağırmaz.
  const second = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(second, null);
  assert.equal(fetchCalls, 1);
});

test('nowplayingUi.refresh: Unknown Channel (10003) ise kayıt silinir', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  const channelMap = new Map([['chan-1', channel]]);
  const client = createFakeClient(channelMap);
  let fetchCalls = 0;
  client.channels.fetch = async () => {
    fetchCalls += 1;
    const err = new Error('Unknown Channel');
    err.code = 10003;
    throw err;
  };
  const ui = createNowplayingUi({ client, logger: { warn: () => {} } });
  await ui.show({ guildId: 'g1', channelId: 'chan-1', track: TRACK, snapshot: SNAPSHOT });

  // Kanal cache'ten düşer; fetch Unknown Channel döner.
  client.channels.cache.delete('chan-1');
  const first = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(first, null);

  // Kayıt silindi: ikinci refresh kanal fetch'ini hiç çağırmaz.
  const second = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(second, null);
  assert.equal(fetchCalls, 1);
});

test('nowplayingUi.refresh: başka kodlu hata kaydı silmez', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  let fetchCalls = 0;
  channel.messages.fetch = async () => {
    fetchCalls += 1;
    const err = new Error('Missing Access');
    err.code = 50001;
    throw err;
  };
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const ui = createNowplayingUi({ client, logger: { warn: () => {} } });
  await ui.show({ guildId: 'g1', channelId: 'chan-1', track: TRACK, snapshot: SNAPSHOT });

  const first = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(first, null);
  const second = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(second, null);
  // Kayıt duruyor: her iki refresh de mesajı fetch etmeyi denedi.
  assert.equal(fetchCalls, 2);
});

test('nowplayingUi.refresh: aynı guild için eşzamanlı refresh, ikincisi atlanır', async () => {
  const { channel, message, resolveEdit } = createBlockingEditChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const ui = createNowplayingUi({ client, logger: { warn: () => {} } });
  await ui.show({ guildId: 'g1', channelId: 'chan-1', track: TRACK, snapshot: SNAPSHOT });

  const first = ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  const second = ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.equal(await second, null);

  // İlk refresh'in mesaj editine ulaşmasını bekle (mikrogörev boşaltma).
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(message.edits.length, 1);
  assert.equal(message.edits[0].embeds.length, 1);
  assert.equal(message.edits[0].components.length, 3);

  resolveEdit();
  const edited = await first;
  assert.ok(edited);

  // In-flight kilidi bırakıldı: yeni refresh çalışır.
  const after = await ui.refresh({ guildId: 'g1', track: TRACK, snapshot: SNAPSHOT });
  assert.ok(after);
  assert.equal(message.edits.length, 2);
});

test('nowplayingUi.startEphemeral: periyodik editReply yapar, bağlantı bitince durur', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const timers = createTimerFake();
  let clock = 1000;
  const ui = createNowplayingUi({
    client,
    logger: { warn: () => {} },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: () => clock,
    ephemeralUpdateMs: 10000,
    ephemeralMaxLifetimeMs: 60000,
  });
  let snapshot = ephemeralSnapshot({ filter: 'bassboost' });
  const { interaction, edits } = createEphemeralInteraction();
  const handle = ui.startEphemeral({
    interaction,
    guildId: 'g1',
    getSnapshot: () => snapshot,
  });
  assert.ok(handle);
  assert.equal(timers.timers.length, 1);
  assert.equal(timers.timers[0].ms, 10000);

  clock += 10000;
  await timers.timers[0].fn();
  assert.equal(edits.length, 1);
  const payload = edits[0];
  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.embeds[0].toJSON().title, 'Şarkı');
  assert.equal(payload.components.length, 3);
  assert.equal(payload.components[0].toJSON().components.length, 5);
  assert.equal(payload.components[1].toJSON().components.length, 3);
  const select = payload.components[2].toJSON().components[0];
  assert.equal(select.custom_id, 'music:filter');
  assert.equal(select.options.find((option) => option.default === true)?.value, 'bassboost');
  assert.equal(timers.timers.length, 2);

  snapshot = ephemeralSnapshot({ connected: false, current: null });
  clock += 10000;
  await timers.timers[1].fn();
  assert.equal(edits.length, 1);
  assert.equal(timers.timers.length, 2);
  ui.destroy();
});

test('nowplayingUi.startEphemeral: editReply hatasında warn loglar ve durur', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const timers = createTimerFake();
  const { logger, calls } = createWarnLogger();
  let clock = 0;
  const ui = createNowplayingUi({
    client,
    logger,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: () => clock,
  });
  let attempts = 0;
  const interaction = {
    id: 'fail-1',
    async editReply() {
      attempts += 1;
      throw new Error('edit failed');
    },
  };
  ui.startEphemeral({
    interaction,
    guildId: 'g1',
    getSnapshot: () => ephemeralSnapshot(),
  });
  clock += 10000;
  await timers.timers[0].fn();
  assert.equal(attempts, 1);
  assert.equal(calls.length, 1);
  assert.equal(timers.timers.length, 1);
});

test('nowplayingUi.startEphemeral: max ömür dolunca edit yapmadan durur', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const timers = createTimerFake();
  let clock = 0;
  const ui = createNowplayingUi({
    client,
    logger: { warn: () => {} },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: () => clock,
    ephemeralUpdateMs: 10000,
    ephemeralMaxLifetimeMs: 15000,
  });
  const { interaction, edits } = createEphemeralInteraction('life-1');
  ui.startEphemeral({
    interaction,
    guildId: 'g1',
    getSnapshot: () => ephemeralSnapshot(),
  });
  clock += 10000;
  await timers.timers[0].fn();
  assert.equal(edits.length, 1);
  assert.equal(timers.timers.length, 2);
  assert.equal(timers.timers[1].ms, 5000);
  clock += 5000;
  await timers.timers[1].fn();
  assert.equal(edits.length, 1);
  assert.equal(timers.timers.length, 2);
});

test('nowplayingUi.destroy: bekleyen ephemeral timer iptal eder', async () => {
  const { channel } = createFakeChannel({ id: 'chan-1' });
  const client = createFakeClient(new Map([['chan-1', channel]]));
  const timers = createTimerFake();
  const ui = createNowplayingUi({
    client,
    logger: { warn: () => {} },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  const { interaction, edits } = createEphemeralInteraction('destroy-1');
  ui.startEphemeral({
    interaction,
    guildId: 'g1',
    getSnapshot: () => ephemeralSnapshot(),
  });
  assert.equal(timers.timers.length, 1);
  ui.destroy();
  assert.equal(timers.timers[0].cleared, true);
  await timers.timers[0].fn();
  assert.equal(edits.length, 0);
});
