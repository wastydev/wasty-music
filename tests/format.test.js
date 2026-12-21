import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDuration, parseDuration, progressBar } from '../src/utils/format.js';
test('süre biçimleri', () => {
  assert.equal(formatDuration(61_000), '1:01');
  assert.equal(formatDuration(3_723_000), '1:02:03');
  assert.equal(formatDuration(-5), '0:00');
  assert.equal(parseDuration('1:02:03'), 3_723_000);
  assert.equal(parseDuration('90'), 90_000);
  assert.equal(parseDuration('1:99'), null);
  assert.equal(parseDuration('-1'), null);
});
test('ilerleme çubuğu sınırları', () => {
  assert.equal(progressBar(0, 100, 5), '🔘━━━━');
  assert.equal(progressBar(50, 100, 5), '━━🔘━━');
  assert.equal(progressBar(100, 100, 5), '━━━━🔘');
  assert.equal(progressBar(0, 0, 5), '🔘━━━━');
});
test('süre biçimleri ek kontroller', () => {
  assert.equal(formatDuration(NaN), '0:00');
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(3_600_000), '1:00:00');
  assert.equal(parseDuration('1:60'), null);
  assert.equal(parseDuration('abc'), null);
  assert.equal(parseDuration('1:2:3'), 3723000);
  assert.equal(progressBar(150, 100, 5), '━━━━🔘');
  assert.equal(progressBar(25, 100), '━━━🔘━━━━━━━━');
});
