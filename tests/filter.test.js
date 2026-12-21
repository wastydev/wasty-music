import test from 'node:test';
import assert from 'node:assert/strict';
import { FILTER_NAMES, getFilterPreset } from '../src/services/filterService.js';

const EXPECTED_NAMES = [
  'off',
  'bassboost',
  'pop',
  'rock',
  'soft',
  'nightcore',
  'vaporwave',
  '8d',
  'karaoke',
  'tremolo',
  'vibrato',
  'lowpass',
];

test('FILTER_NAMES 12 isim içerir ve dondurulmuştur', () => {
  assert.deepEqual(FILTER_NAMES, EXPECTED_NAMES);
  assert.equal(Object.isFrozen(FILTER_NAMES), true);
  assert.throws(() => {
    FILTER_NAMES.push('extra');
  }, TypeError);
});

test('off preseti boş nesne döner', () => {
  assert.deepEqual(getFilterPreset('off'), {});
});

test('nightcore ve bassboost tam değerleri', () => {
  assert.deepEqual(getFilterPreset('nightcore'), {
    timescale: { speed: 1.2, pitch: 1.2, rate: 1 },
  });
  assert.deepEqual(getFilterPreset('bassboost'), {
    equalizer: [
      { band: 0, gain: 0.25 },
      { band: 1, gain: 0.2 },
      { band: 2, gain: 0.15 },
      { band: 3, gain: 0.1 },
      { band: 4, gain: 0.05 },
    ],
  });
});

test('tüm isimler geçerli ve bilinmeyen isim RangeError fırlatır', () => {
  for (const name of EXPECTED_NAMES) {
    assert.equal(typeof getFilterPreset(name), 'object');
  }
  assert.throws(() => getFilterPreset('bogus'), RangeError);
  assert.throws(() => getFilterPreset(''), RangeError);
  assert.throws(() => getFilterPreset('__proto__'), RangeError);
  assert.throws(() => getFilterPreset(undefined), RangeError);
  assert.throws(() => getFilterPreset(42), RangeError);
});

test('dönen nesne her çağrıda derin kopyadır', () => {
  const first = getFilterPreset('bassboost');
  assert.notEqual(first, getFilterPreset('bassboost'));
  assert.notEqual(first.equalizer, getFilterPreset('bassboost').equalizer);
  first.equalizer[0].gain = 99;
  first.equalizer.push({ band: 9, gain: 9 });
  assert.deepEqual(getFilterPreset('bassboost'), {
    equalizer: [
      { band: 0, gain: 0.25 },
      { band: 1, gain: 0.2 },
      { band: 2, gain: 0.15 },
      { band: 3, gain: 0.1 },
      { band: 4, gain: 0.05 },
    ],
  });

  const second = getFilterPreset('nightcore');
  first.timescale = null;
  second.timescale.speed = 5;
  assert.deepEqual(getFilterPreset('nightcore'), {
    timescale: { speed: 1.2, pitch: 1.2, rate: 1 },
  });
});

test('her preset beklenen üst düzey alanı taşır', () => {
  assert.deepEqual(getFilterPreset('pop'), {
    equalizer: [
      { band: 0, gain: -0.05 },
      { band: 1, gain: 0.05 },
      { band: 2, gain: 0.1 },
      { band: 3, gain: 0.1 },
      { band: 4, gain: 0.05 },
    ],
  });
  assert.deepEqual(getFilterPreset('rock'), {
    equalizer: [
      { band: 0, gain: 0.15 },
      { band: 1, gain: 0.1 },
      { band: 2, gain: 0.05 },
      { band: 3, gain: -0.05 },
      { band: 4, gain: -0.1 },
    ],
  });
  assert.deepEqual(getFilterPreset('soft'), {
    equalizer: [
      { band: 0, gain: 0.05 },
      { band: 1, gain: 0.05 },
      { band: 2, gain: 0 },
      { band: 3, gain: -0.05 },
      { band: 4, gain: -0.05 },
    ],
  });
  assert.deepEqual(getFilterPreset('vaporwave'), {
    timescale: { speed: 0.85, pitch: 0.85, rate: 1 },
  });
  assert.deepEqual(getFilterPreset('8d'), { rotation: { rotationHz: 0.2 } });
  assert.deepEqual(getFilterPreset('karaoke'), {
    karaoke: { level: 1, monoLevel: 1, filterBand: 220, filterWidth: 100 },
  });
  assert.deepEqual(getFilterPreset('tremolo'), { tremolo: { frequency: 4, depth: 0.75 } });
  assert.deepEqual(getFilterPreset('vibrato'), { vibrato: { frequency: 4, depth: 0.75 } });
  assert.deepEqual(getFilterPreset('lowpass'), { lowPass: { smoothing: 20 } });
});
