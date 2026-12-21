import test from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits } from 'discord.js';
import {
  applyQualityToChannel,
  maxBitrateForTier,
  targetChannelBitrate,
  volumeGain,
} from '../src/services/voiceService.js';

function createLoggerStub() {
  const calls = { debug: [], info: [], warn: [], error: [] };
  const logger = {};
  for (const level of Object.keys(calls)) {
    logger[level] = (...args) => calls[level].push(args);
  }
  return { logger, calls };
}

function makeChannel({
  bitrate = 64000,
  premiumTier = 0,
  canManageChannel = true,
  memberCanManage = false,
  permissionsForResult = undefined,
  setBitrateImpl,
} = {}) {
  const setBitrateCalls = [];
  const permissionsForCalls = [];
  const channel = {
    id: 'channel-1',
    bitrate,
    guild: { premiumTier },
    permissionsForCalls,
    setBitrateCalls,
    permissionsFor(member) {
      permissionsForCalls.push(member);
      return permissionsForResult === undefined
        ? {
            has: (flag) => (flag === PermissionFlagsBits.ManageChannels ? canManageChannel : false),
          }
        : permissionsForResult;
    },
    async setBitrate(target, reason) {
      setBitrateCalls.push({ target, reason });
      if (setBitrateImpl) {
        return setBitrateImpl(target, reason);
      }
      return undefined;
    },
  };
  const botMember = {
    id: 'bot-1',
    permissions: {
      has: (flag) => (flag === PermissionFlagsBits.ManageChannels ? memberCanManage : false),
    },
  };
  return { channel, botMember };
}

test('maxBitrateForTier 0-3 eşlemesi ve geçersiz değerler', () => {
  assert.equal(maxBitrateForTier(0), 96000);
  assert.equal(maxBitrateForTier(1), 128000);
  assert.equal(maxBitrateForTier(2), 256000);
  assert.equal(maxBitrateForTier(3), 384000);
});

test('maxBitrateForTier 0-3 dışını clamp eder ve geçersizlerde 96000 döner', () => {
  assert.equal(maxBitrateForTier(9), 384000);
  assert.equal(maxBitrateForTier(-1), 96000);
  assert.equal(maxBitrateForTier(undefined), 96000);
  assert.equal(maxBitrateForTier(null), 96000);
  assert.equal(maxBitrateForTier('abc'), 96000);
  assert.equal(maxBitrateForTier(Number.NaN), 96000);
  assert.equal(maxBitrateForTier(Number.POSITIVE_INFINITY), 96000);
  assert.equal(maxBitrateForTier('2'), 256000);
  assert.equal(maxBitrateForTier(2.9), 256000);
  assert.equal(maxBitrateForTier(3.9), 384000);
});

test('targetChannelBitrate yalnızca bitrate artırır', () => {
  const base = { autoMaxBitrate: true, canManage: true };
  assert.equal(targetChannelBitrate({ ...base, bitrate: 64000, premiumTier: 2 }), 256000);
  assert.equal(targetChannelBitrate({ ...base, bitrate: 128000, premiumTier: 2 }), 256000);
  assert.equal(targetChannelBitrate({ ...base, bitrate: 256000, premiumTier: 2 }), null);
  assert.equal(targetChannelBitrate({ ...base, bitrate: 384000, premiumTier: 2 }), null);
  assert.equal(targetChannelBitrate({ ...base, bitrate: 96000, premiumTier: 0 }), null);
});

test('targetChannelBitrate bayrak kapalı veya yetki yoksa null döner', () => {
  assert.equal(
    targetChannelBitrate({
      bitrate: 64000,
      premiumTier: 3,
      autoMaxBitrate: false,
      canManage: true,
    }),
    null,
  );
  assert.equal(
    targetChannelBitrate({
      bitrate: 64000,
      premiumTier: 3,
      autoMaxBitrate: true,
      canManage: false,
    }),
    null,
  );
});

test('targetChannelBitrate mevcut bitrate geçersizse 0 kabul eder', () => {
  const base = { autoMaxBitrate: true, canManage: true, premiumTier: 1 };
  assert.equal(targetChannelBitrate({ ...base, bitrate: undefined }), 128000);
  assert.equal(targetChannelBitrate({ ...base, bitrate: Number.NaN }), 128000);
  assert.equal(targetChannelBitrate({ ...base, bitrate: '64000' }), 128000);
  assert.equal(
    targetChannelBitrate({
      bitrate: 0,
      premiumTier: undefined,
      autoMaxBitrate: true,
      canManage: true,
    }),
    96000,
  );
});

test('applyQualityToChannel kanal bitrate artırır ve sonucu döner', async () => {
  const { channel, botMember } = makeChannel({ bitrate: 64000, premiumTier: 2 });
  const { logger, calls } = createLoggerStub();

  const result = await applyQualityToChannel(channel, {
    autoMaxBitrate: true,
    botMember,
    logger,
  });

  assert.deepEqual(result, { changed: true, bitrate: 256000 });
  assert.deepEqual(channel.setBitrateCalls, [
    { target: 256000, reason: 'Wasty Music: otomatik ses kalitesi' },
  ]);
  assert.equal(channel.permissionsForCalls[0], botMember);
  assert.equal(calls.warn.length, 0);
});

test('applyQualityToChannel kanal overwrite izni false ise üye iznine düşmez', async () => {
  const { channel, botMember } = makeChannel({
    bitrate: 64000,
    premiumTier: 3,
    canManageChannel: false,
    memberCanManage: true,
  });
  const { logger } = createLoggerStub();

  const result = await applyQualityToChannel(channel, {
    autoMaxBitrate: true,
    botMember,
    logger,
  });

  assert.deepEqual(result, { changed: false, bitrate: null });
  assert.equal(channel.setBitrateCalls.length, 0);
});

test('applyQualityToChannel permissionsFor null dönerse üye iznine düşer', async () => {
  const { channel, botMember } = makeChannel({
    bitrate: 64000,
    premiumTier: 1,
    permissionsForResult: null,
    memberCanManage: true,
  });
  const { logger } = createLoggerStub();

  const result = await applyQualityToChannel(channel, {
    autoMaxBitrate: true,
    botMember,
    logger,
  });

  assert.deepEqual(result, { changed: true, bitrate: 128000 });
  assert.equal(channel.setBitrateCalls.length, 1);
});

test('applyQualityToChannel permissionsFor yoksa üye iznine düşer', async () => {
  const setBitrateCalls = [];
  const channel = {
    id: 'channel-2',
    bitrate: 64000,
    guild: { premiumTier: 1 },
    async setBitrate(target, reason) {
      setBitrateCalls.push({ target, reason });
    },
  };
  const botMember = {
    permissions: { has: (flag) => flag === PermissionFlagsBits.ManageChannels },
  };
  const { logger } = createLoggerStub();

  const result = await applyQualityToChannel(channel, {
    autoMaxBitrate: true,
    botMember,
    logger,
  });

  assert.deepEqual(result, { changed: true, bitrate: 128000 });
  assert.equal(setBitrateCalls.length, 1);
});

test('applyQualityToChannel permissionsFor null ve üye izni yoksa değiştirmez', async () => {
  const { channel, botMember } = makeChannel({
    bitrate: 64000,
    premiumTier: 3,
    permissionsForResult: null,
    memberCanManage: false,
  });
  const { logger } = createLoggerStub();

  const result = await applyQualityToChannel(channel, {
    autoMaxBitrate: true,
    botMember,
    logger,
  });

  assert.deepEqual(result, { changed: false, bitrate: null });
  assert.equal(channel.setBitrateCalls.length, 0);
});

test('applyQualityToChannel hedef yoksa setBitrate çağırmaz', async () => {
  const { channel, botMember } = makeChannel({ bitrate: 384000, premiumTier: 2 });
  const { logger } = createLoggerStub();

  const result = await applyQualityToChannel(channel, {
    autoMaxBitrate: true,
    botMember,
    logger,
  });
  assert.deepEqual(result, { changed: false, bitrate: null });
  assert.equal(channel.setBitrateCalls.length, 0);

  const autoOff = makeChannel({ bitrate: 64000, premiumTier: 2 });
  const offResult = await applyQualityToChannel(autoOff.channel, {
    autoMaxBitrate: false,
    botMember: autoOff.botMember,
    logger,
  });
  assert.deepEqual(offResult, { changed: false, bitrate: null });
  assert.equal(autoOff.channel.setBitrateCalls.length, 0);
});

test('applyQualityToChannel setBitrate hatasını yutar ve logger.warn çağırır', async () => {
  const err = new Error('rate limited');
  const { channel, botMember } = makeChannel({
    bitrate: 64000,
    premiumTier: 2,
    setBitrateImpl: async () => {
      throw err;
    },
  });
  const { logger, calls } = createLoggerStub();

  const result = await applyQualityToChannel(channel, {
    autoMaxBitrate: true,
    botMember,
    logger,
  });

  assert.deepEqual(result, { changed: false, bitrate: null });
  assert.equal(calls.warn.length, 1);
  const [payload, message] = calls.warn[0];
  assert.equal(payload.err, err);
  assert.equal(payload.channelId, channel.id);
  assert.equal(payload.target, 256000);
  assert.equal(typeof message, 'string');
  assert.ok(message.length > 0);
});

test('volumeGain 0-150 aralığına clamp eder, ×10 yoktur', () => {
  assert.equal(volumeGain(0), 0);
  assert.equal(volumeGain(80), 80);
  assert.equal(volumeGain(100), 100);
  assert.equal(volumeGain(150), 150);
  assert.equal(volumeGain(151), 150);
  assert.equal(volumeGain(200), 150);
  assert.equal(volumeGain(-5), 0);
  assert.equal(volumeGain(80.9), 80);
  assert.equal(volumeGain('80'), 80);
});

test('volumeGain geçersiz değerlerde 0 döner', () => {
  assert.equal(volumeGain(Number.NaN), 0);
  assert.equal(volumeGain(undefined), 0);
  assert.equal(volumeGain(null), 0);
  assert.equal(volumeGain('abc'), 0);
  assert.equal(volumeGain(Number.POSITIVE_INFINITY), 0);
  assert.equal(volumeGain(Number.NEGATIVE_INFINITY), 0);
});
