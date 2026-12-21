import test from 'node:test';
import assert from 'node:assert/strict';
import { redact } from '../src/utils/redact.js';

test('redact: env secret tam ve URL-encoded biçimini maskeler', () => {
  const env = { DISCORD_TOKEN: 'super secret+value/1' };
  const output = redact('ham: super secret+value/1 ve kodlu: super%20secret%2Bvalue%2F1', env);
  assert.ok(!output.includes('super secret+value/1'));
  assert.ok(!output.includes('super%20secret%2Bvalue%2F1'));
  assert.equal(output, 'ham: [redacted] ve kodlu: [redacted]');
});

test('redact: Discord bot token formatını maskeler', () => {
  const token = `${'a'.repeat(24)}.${'b'.repeat(6)}.${'c'.repeat(27)}`;
  const output = redact(`kimlik: ${token}`, {});
  assert.ok(!output.includes(token));
  assert.equal(output, 'kimlik: [redacted]');
});

test('redact: anahtar/değer çiftlerini maskeler', () => {
  const output = redact('DISCORD_TOKEN=abc123 ve password: hunter2', {});
  assert.equal(output, 'DISCORD_TOKEN=[redacted] ve password: [redacted]');
  assert.ok(!output.includes('abc123'));
  assert.ok(!output.includes('hunter2'));
});

test('redact: Authorization Bearer ve Bot başlıklarını maskeler', () => {
  const bearer = redact('Authorization: Bearer abcdefgh12345678', {});
  assert.ok(!bearer.includes('abcdefgh12345678'));
  assert.ok(bearer.includes('[redacted]'));

  const bot = redact('Bot abcdefgh12345678', {});
  assert.equal(bot, 'Bot [redacted]');
  assert.ok(!bot.includes('abcdefgh12345678'));
});

test('redact: token içermeyen normal kelimeleri maskelemez', () => {
  assert.equal(redact('connect: enabled', {}), 'connect: enabled');
  assert.equal(redact('connection: ok, secretless değil', {}), 'connection: ok, secretless değil');
});

test('redact: ikinci geçiş idempotenttir, [redacted] bozulmaz', () => {
  const input =
    'DISCORD_TOKEN=abc123 password: hunter2 Authorization: Bearer abcdefgh12345678 Bot abcdefgh87654321';
  const once = redact(input, {});
  const twice = redact(once, {});
  assert.equal(twice, once);
  assert.ok(!once.includes('abc123'));
  assert.ok(!once.includes('hunter2'));
  assert.ok(!once.includes('abcdefgh12345678'));
  assert.ok(!once.includes('abcdefgh87654321'));
});

test('redact: Error stack ve message içindeki secret maskelenir', () => {
  const env = { LAVALINK_PASSWORD: 'hunter2secret' };
  const err = new Error('bağlantı başarısız: hunter2secret');
  const output = redact(err, env);
  assert.ok(output.includes('Error'));
  assert.ok(output.includes('[redacted]'));
  assert.ok(!output.includes('hunter2secret'));

  const messageOnly = new Error('mesaj hunter2secret');
  messageOnly.stack = undefined;
  assert.equal(redact(messageOnly, env), 'mesaj [redacted]');
});

test('redact: 4 karakterden kısa env değeri maskelenmez, 4 karakter maskelenir', () => {
  assert.equal(redact('kısa: abc', { DISCORD_TOKEN: 'abc' }), 'kısa: abc');
  assert.equal(redact('sınır: abcd', { DISCORD_TOKEN: 'abcd' }), 'sınır: [redacted]');
});

test('redact: yalnız verilen env parametresini kullanır, [redacted] olan secret atlanır', () => {
  const env = { DEEZER_ARL: 'deezer-secret-value' };
  assert.equal(redact('değer deezer-secret-value', env), 'değer [redacted]');
  assert.equal(redact('değer [redacted]', { DISCORD_TOKEN: '[redacted]' }), 'değer [redacted]');
});
