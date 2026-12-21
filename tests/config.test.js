import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/config/config.js';
import { LIMITS, BRAND } from '../src/config/constants.js';

const require = createRequire(import.meta.url);
const base = {
  DISCORD_TOKEN: 'token-value',
  CLIENT_ID: '123456789012345678',
  LAVALINK_PASSWORD: 'strong-password-value',
};

test('config varsayılanları ve zorunlu alanları doğrular', () => {
  const cfg = loadConfig(base);
  assert.equal(cfg.lavalink.host, '127.0.0.1');
  assert.equal(cfg.lavalink.port, 2333);
  assert.equal(cfg.devGuildId, null);
  assert.deepEqual(cfg.ownerIds, []);
  assert.equal(BRAND, 'Wasty Music');
  assert.equal(LIMITS.QUEUE_MAX, 500);
  assert.throws(() => loadConfig({ ...base, DISCORD_TOKEN: '' }), /DISCORD_TOKEN/);
  assert.throws(() => loadConfig({ ...base, CLIENT_ID: 'abc' }), /CLIENT_ID/);
  assert.throws(() => loadConfig({ ...base, LAVALINK_PASSWORD: 'change-me' }), /LAVALINK_PASSWORD/);
  assert.throws(() => loadConfig({ ...base, LAVALINK_PORT: '70000' }), /LAVALINK_PORT/);
  assert.throws(() => loadConfig({ ...base, DISCORD_TOKEN: 'your_token_here' }), /DISCORD_TOKEN/);
});

test('ecosystem dosyaları RAM disiplini ve ayrı süreç adlarını taşır', () => {
  const bot = require('../ecosystem.config.cjs').apps[0];
  const ll = require('../ecosystem.lavalink.config.cjs').apps[0];
  assert.equal(bot.name, 'music-bot');
  assert.equal(bot.exec_mode, 'fork');
  assert.equal(bot.instances, 1);
  assert.equal(bot.watch, false);
  assert.equal(bot.max_memory_restart, '350M');
  assert.equal(ll.name, 'music-lavalink');
  assert.match(ll.args, /-Xmx384m/);
  assert.match(ll.args, /-XX:\+UseG1GC/);
  assert.match(ll.args, /-XX:MaxGCPauseMillis=50/);
  assert.equal(ll.max_memory_restart, '600M');
  assert.doesNotMatch(JSON.stringify([bot, ll]), /DISCORD_TOKEN|LAVALINK_PASSWORD/);
});

test('CI workflow checkout ve Lavalink örnek YAML hiyerarşisi', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci, /actions\/checkout@v4/);

  const yml = readFileSync(new URL('../lavalink/application.example.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(yml, /lavalink\.server\.password/);
  assert.doesNotMatch(yml, /lavalink\.plugins:/);
  for (const line of yml.split('\n')) {
    assert.doesNotMatch(line, /^\s*(sources|filters)\./, `eski düz noktalı anahtar: ${line}`);
  }
  assert.match(yml, /^plugins:$/m);
  assert.match(yml, /^\s+clients:$/m);
  assert.match(yml, /^lavalink:$/m);
  assert.match(yml, /^ {2}server:$/m);
  assert.match(yml, /^ {4}sources:$/m);
  assert.match(yml, /^ {4}filters:$/m);
  assert.match(yml, /^ {6}local: false$/m);
  assert.match(
    yml,
    /^ {4}(opusEncodingQuality|resamplingQuality|bufferDurationMs|frameBufferDurationMs):/m,
  );
  assert.doesNotMatch(
    yml,
    /^(opusEncodingQuality|resamplingQuality|bufferDurationMs|frameBufferDurationMs):/m,
  );
});
