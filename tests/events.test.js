import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Events, GatewayIntentBits, IntentsBitField } from 'discord.js';
import { CLIENT_INTENTS, createDiscordClient } from '../src/core/client.js';
import { loadEvents, registerEvents } from '../src/handlers/eventHandler.js';

const EVENTS_DIR = fileURLToPath(new URL('../src/events', import.meta.url));

function makeFakeClient() {
  const listeners = [];
  return {
    listeners,
    user: { id: 'bot-user' },
    on(name, handler) {
      listeners.push({ name, handler, once: false });
    },
    once(name, handler) {
      listeners.push({ name, handler, once: true });
    },
  };
}

function makeLogger() {
  const errors = [];
  const infos = [];
  return {
    logger: {
      debug() {},
      info(...args) {
        infos.push(args);
      },
      warn() {},
      error(...args) {
        errors.push(args);
      },
    },
    errors,
    infos,
  };
}

test('CLIENT_INTENTS yalnız Guilds ve GuildVoiceStates bitlerini içerir', () => {
  assert.equal(typeof CLIENT_INTENTS, 'number');
  const field = new IntentsBitField(CLIENT_INTENTS);
  assert.equal(field.has(GatewayIntentBits.Guilds), true);
  assert.equal(field.has(GatewayIntentBits.GuildVoiceStates), true);
  assert.equal(field.has(GatewayIntentBits.GuildMembers), false);
  assert.equal(field.has(GatewayIntentBits.GuildMessages), false);
  assert.equal(field.has(GatewayIntentBits.MessageContent), false);
  assert.equal(field.has(GatewayIntentBits.DirectMessages), false);
});

test('createDiscordClient aynı intent maskesiyle istemci oluşturur', (t) => {
  const client = createDiscordClient();
  t.after(() => client.destroy());
  const intents =
    client.options.intents instanceof IntentsBitField
      ? client.options.intents.bitfield
      : Number(client.options.intents);
  assert.equal(intents, CLIENT_INTENTS);
  const field = new IntentsBitField(intents);
  assert.equal(field.has(GatewayIntentBits.Guilds), true);
  assert.equal(field.has(GatewayIntentBits.GuildVoiceStates), true);
  assert.equal(field.has(GatewayIntentBits.MessageContent), false);
});

test('loadEvents src/events altındaki 4 event modülünü yükler', async () => {
  const events = await loadEvents(EVENTS_DIR);
  assert.equal(events.length, 4);
  const names = events.map((event) => event.name).sort();
  assert.deepEqual(names, [
    Events.ChannelDelete,
    Events.ClientReady,
    Events.InteractionCreate,
    Events.VoiceStateUpdate,
  ]);
  for (const event of events) {
    assert.equal(typeof event.execute, 'function');
  }
  const ready = events.find((event) => event.name === Events.ClientReady);
  assert.equal(ready.once, true);
  for (const event of events.filter((item) => item.name !== Events.ClientReady)) {
    assert.notEqual(event.once, true);
  }
});

test('loadEvents göreli yol kabul eder', async () => {
  const events = await loadEvents('src/events');
  assert.equal(events.length, 4);
});

test('loadEvents geçersiz event modülünü dosya adıyla reddeder', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'events-invalid-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'bad.js'), "export default { name: 'broken' };\n");
  await assert.rejects(() => loadEvents(dir), /bad\.js/);
});

test('registerEvents ready için once, diğerleri için on kaydeder', async () => {
  const events = await loadEvents(EVENTS_DIR);
  const client = makeFakeClient();
  const { logger } = makeLogger();
  registerEvents(client, events, {}, logger);
  assert.equal(client.listeners.length, 4);
  const ready = client.listeners.find((item) => item.name === Events.ClientReady);
  assert.equal(ready.once, true);
  for (const item of client.listeners.filter((entry) => entry.name !== Events.ClientReady)) {
    assert.equal(item.once, false);
  }
});

test('ready event onClientReady çağırır ve restored/failed loglar', async () => {
  const events = await loadEvents(EVENTS_DIR);
  const client = makeFakeClient();
  const clientCalls = [];
  const { logger, infos } = makeLogger();
  const ctx = {
    logger,
    client,
    music: {
      async onClientReady(arg) {
        clientCalls.push(arg);
        return { restored: ['g1'], failed: ['g2'] };
      },
    },
  };
  registerEvents(client, events, ctx, logger);
  const ready = client.listeners.find((item) => item.name === Events.ClientReady);
  await ready.handler(client);

  assert.deepEqual(clientCalls, [client]);
  assert.ok(infos.length >= 2);
  const hasResult = infos.some((args) =>
    args.some(
      (arg) =>
        arg &&
        typeof arg === 'object' &&
        Array.isArray(arg.restored) &&
        arg.restored[0] === 'g1' &&
        Array.isArray(arg.failed) &&
        arg.failed[0] === 'g2',
    ),
  );
  assert.equal(hasResult, true);
});

test('interactionCreate ctx.handleInteraction çağırır', async () => {
  const events = await loadEvents(EVENTS_DIR);
  const client = makeFakeClient();
  const { logger } = makeLogger();
  const seen = [];
  const interaction = { id: 'i1' };
  const ctx = {
    logger,
    client,
    async handleInteraction(arg) {
      seen.push(arg);
    },
  };
  registerEvents(client, events, ctx, logger);
  const listener = client.listeners.find((item) => item.name === Events.InteractionCreate);
  await listener.handler(interaction);
  assert.deepEqual(seen, [interaction]);
});

test('voiceStateUpdate bot id ile music.handleVoiceStateUpdate çağırır', async () => {
  const events = await loadEvents(EVENTS_DIR);
  const client = makeFakeClient();
  const { logger } = makeLogger();
  const calls = [];
  const ctx = {
    logger,
    client,
    music: {
      handleVoiceStateUpdate(...args) {
        calls.push(args);
      },
    },
  };
  registerEvents(client, events, ctx, logger);
  const listener = client.listeners.find((item) => item.name === Events.VoiceStateUpdate);
  const oldState = { id: 'old' };
  const newState = { id: 'next' };
  await listener.handler(oldState, newState);
  assert.deepEqual(calls, [[oldState, newState, 'bot-user']]);
});

test('channelDelete guild varsa handleChannelDeleted çağırır, yoksa çağırmaz', async () => {
  const events = await loadEvents(EVENTS_DIR);
  const client = makeFakeClient();
  const { logger } = makeLogger();
  const calls = [];
  const ctx = {
    logger,
    client,
    music: {
      handleChannelDeleted(...args) {
        calls.push(args);
      },
    },
  };
  registerEvents(client, events, ctx, logger);
  const listener = client.listeners.find((item) => item.name === Events.ChannelDelete);
  await listener.handler({ id: 'c1', guild: { id: 'g1' } });
  await listener.handler({ id: 'c2', guild: null });
  assert.deepEqual(calls, [['c1', 'g1']]);
});

test('registerEvents event hatasını loglar ve yutar', async () => {
  const client = makeFakeClient();
  const { logger, errors } = makeLogger();
  const events = [
    {
      name: 'customThrowing',
      async execute() {
        throw new Error('boom');
      },
    },
  ];
  registerEvents(client, events, {}, logger);
  const listener = client.listeners.find((item) => item.name === 'customThrowing');
  await assert.doesNotReject(() => listener.handler('arg'));
  assert.equal(errors.length, 1);
  const payload = errors[0][0];
  assert.equal(payload.event, 'customThrowing');
  assert.ok(payload.err instanceof Error);
  assert.equal(payload.err.message, 'boom');
});
