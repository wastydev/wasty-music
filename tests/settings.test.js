import test from 'node:test';
import assert from 'node:assert/strict';
import { createTempDb } from './helpers/tempDb.js';
import { DEFAULT_SETTINGS, createSettingsService } from '../src/services/settingsService.js';
import { ValidationError } from '../src/core/errors.js';
import { text } from '../src/ui/text.js';

const expectValidation = (fn, message) => {
  assert.throws(
    fn,
    (err) => err instanceof ValidationError && err.message === message,
    `beklenen ValidationError mesajı: ${message}`,
  );
};

test('DEFAULT_SETTINGS dondurulmuş ve beklenen değerlerde', () => {
  assert.deepEqual(DEFAULT_SETTINGS, {
    djRoleId: null,
    stay247: false,
    stayChannelId: null,
    defaultVolume: 80,
    maxBitrate: true,
  });
  assert.equal(Object.isFrozen(DEFAULT_SETTINGS), true);
});

test('satır yokken get varsayılanları döner', () => {
  const { db, cleanup } = createTempDb();
  try {
    const settings = createSettingsService(db);
    assert.deepEqual(settings.get('g1'), {
      guildId: 'g1',
      djRoleId: null,
      stay247: false,
      stayChannelId: null,
      defaultVolume: 80,
      maxBitrate: true,
    });
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM guild_settings').get().c, 0);
  } finally {
    cleanup();
  }
});

test('kısmi update önceki alanları korur, kalıcıdır ve updated_at ms tamsayıdır', () => {
  const { db, cleanup } = createTempDb();
  try {
    let current = 1_000;
    const settings = createSettingsService(db, { now: () => current });
    settings.update('g1', { djRoleId: 'r1', defaultVolume: 65 });
    current = 2_000;
    const updated = settings.update('g1', { stay247: true, stayChannelId: 'c1' });
    assert.deepEqual(updated, {
      guildId: 'g1',
      djRoleId: 'r1',
      stay247: true,
      stayChannelId: 'c1',
      defaultVolume: 65,
      maxBitrate: true,
    });
    current = 3_000;
    const cleared = settings.update('g1', { djRoleId: null });
    assert.equal(cleared.djRoleId, null);
    assert.equal(cleared.stay247, true);
    assert.equal(cleared.stayChannelId, 'c1');

    const row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get('g1');
    assert.equal(row.max_bitrate, 1);
    assert.equal(row.stay_247, 1);
    assert.equal(row.default_volume, 65);
    assert.equal(row.updated_at, 3_000);
    assert.equal(Number.isInteger(row.updated_at), true);

    const fresh = createSettingsService(db);
    assert.deepEqual(fresh.get('g1'), cleared);
  } finally {
    cleanup();
  }
});

test('maxBitrate boolean olarak 0/1 kaydedilir, sınır ses seviyeleri kabul edilir', () => {
  const { db, cleanup } = createTempDb();
  try {
    const settings = createSettingsService(db);
    assert.deepEqual(
      settings.update('g1', { maxBitrate: false, defaultVolume: 0 }).maxBitrate,
      false,
    );
    assert.equal(settings.get('g1').defaultVolume, 0);
    assert.equal(
      db.prepare("SELECT max_bitrate FROM guild_settings WHERE guild_id = 'g1'").get().max_bitrate,
      0,
    );
    assert.equal(settings.update('g1', { defaultVolume: 150 }).defaultVolume, 150);
    assert.equal(settings.update('g1', { maxBitrate: true }).maxBitrate, true);
    assert.equal(
      db.prepare("SELECT max_bitrate FROM guild_settings WHERE guild_id = 'g1'").get().max_bitrate,
      1,
    );
  } finally {
    cleanup();
  }
});

test('boş patch mevcut değerleri korur ve kaydı upsert eder', () => {
  const { db, cleanup } = createTempDb();
  try {
    let current = 500;
    const settings = createSettingsService(db, { now: () => current });
    current = 750;
    const result = settings.update('g1', {});
    assert.deepEqual(result, {
      guildId: 'g1',
      djRoleId: null,
      stay247: false,
      stayChannelId: null,
      defaultVolume: 80,
      maxBitrate: true,
    });
    const row = db.prepare('SELECT updated_at FROM guild_settings WHERE guild_id = ?').get('g1');
    assert.equal(row.updated_at, 750);
  } finally {
    cleanup();
  }
});

test('geçersiz defaultVolume değerleri reddedilir ve satır yazılmaz', () => {
  const { db, cleanup } = createTempDb();
  try {
    const settings = createSettingsService(db);
    for (const value of [
      151,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '80',
      null,
      undefined,
    ]) {
      expectValidation(
        () => settings.update('g1', { defaultVolume: value }),
        text.errors.invalidVolume,
      );
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM guild_settings').get().c, 0);
  } finally {
    cleanup();
  }
});

test('boolean olmayan stay247 ve maxBitrate reddedilir', () => {
  const { db, cleanup } = createTempDb();
  try {
    const settings = createSettingsService(db);
    for (const value of [0, 1, 'true', null, undefined, '']) {
      expectValidation(() => settings.update('g1', { maxBitrate: value }), text.errors.generic);
      expectValidation(() => settings.update('g1', { stay247: value }), text.errors.generic);
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM guild_settings').get().c, 0);
  } finally {
    cleanup();
  }
});

test('djRoleId ve stayChannelId null veya string olmalı, trim edilir ve boş değer null olur', () => {
  const { db, cleanup } = createTempDb();
  try {
    const settings = createSettingsService(db);
    for (const key of ['djRoleId', 'stayChannelId']) {
      for (const value of [123, true, {}, []]) {
        expectValidation(() => settings.update('g1', { [key]: value }), text.errors.generic);
      }
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM guild_settings').get().c, 0);

    assert.equal(settings.update('g1', { djRoleId: ' 123 ' }).djRoleId, '123');
    assert.equal(settings.update('g1', { djRoleId: '   ' }).djRoleId, null);
    assert.equal(settings.update('g1', { djRoleId: '' }).djRoleId, null);
    assert.equal(settings.update('g1', { stayChannelId: '   ' }).stayChannelId, null);
    assert.equal(settings.update('g1', { stayChannelId: ' chan-1 ' }).stayChannelId, 'chan-1');
    const cleared = settings.update('g1', { djRoleId: null, stayChannelId: null });
    assert.equal(cleared.djRoleId, null);
    assert.equal(cleared.stayChannelId, null);
  } finally {
    cleanup();
  }
});

test('bilinmeyen anahtar RangeError fırlatır ve mesajda anahtar adı geçer', () => {
  const { db, cleanup } = createTempDb();
  try {
    const settings = createSettingsService(db);
    assert.throws(
      () => settings.update('g1', { defaultVolume: 50, theme: 'dark' }),
      (err) => err instanceof RangeError && err.message.includes('theme'),
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM guild_settings').get().c, 0);
  } finally {
    cleanup();
  }
});

test('listStay247 yalnız açık ve kanallı kayıtları guild_id sırasıyla döndürür', () => {
  const { db, cleanup } = createTempDb();
  try {
    const settings = createSettingsService(db);
    settings.update('g2', {
      stay247: true,
      stayChannelId: 'c2',
      defaultVolume: 70,
      djRoleId: 'r2',
    });
    settings.update('g1', { stay247: true, stayChannelId: 'c1' });
    settings.update('g3', { stay247: false, stayChannelId: 'c3' });
    settings.update('g4', { stay247: true, stayChannelId: null });
    assert.deepEqual(settings.listStay247(), [
      { guildId: 'g1', stayChannelId: 'c1', defaultVolume: 80, djRoleId: null },
      { guildId: 'g2', stayChannelId: 'c2', defaultVolume: 70, djRoleId: 'r2' },
    ]);

    settings.update('g1', { stayChannelId: null });
    settings.update('g2', { stay247: false });
    assert.deepEqual(settings.listStay247(), []);

    settings.update('g4', { stayChannelId: 'c4' });
    assert.deepEqual(settings.listStay247(), [
      { guildId: 'g4', stayChannelId: 'c4', defaultVolume: 80, djRoleId: null },
    ]);
  } finally {
    cleanup();
  }
});
