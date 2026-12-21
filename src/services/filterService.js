/**
 * Lavalink filter presetleri.
 * `getFilterPreset` her çağrıda derin kopya döner; çağıran taraf güvenle mutasyona uğratabilir.
 */

export const FILTER_NAMES = Object.freeze([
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
]);

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      freezeDeep(child);
    }
    Object.freeze(value);
  }
  return value;
}

const PRESETS = freezeDeep({
  off: {},
  bassboost: {
    equalizer: [
      { band: 0, gain: 0.25 },
      { band: 1, gain: 0.2 },
      { band: 2, gain: 0.15 },
      { band: 3, gain: 0.1 },
      { band: 4, gain: 0.05 },
    ],
  },
  pop: {
    equalizer: [
      { band: 0, gain: -0.05 },
      { band: 1, gain: 0.05 },
      { band: 2, gain: 0.1 },
      { band: 3, gain: 0.1 },
      { band: 4, gain: 0.05 },
    ],
  },
  rock: {
    equalizer: [
      { band: 0, gain: 0.15 },
      { band: 1, gain: 0.1 },
      { band: 2, gain: 0.05 },
      { band: 3, gain: -0.05 },
      { band: 4, gain: -0.1 },
    ],
  },
  soft: {
    equalizer: [
      { band: 0, gain: 0.05 },
      { band: 1, gain: 0.05 },
      { band: 2, gain: 0 },
      { band: 3, gain: -0.05 },
      { band: 4, gain: -0.05 },
    ],
  },
  nightcore: { timescale: { speed: 1.2, pitch: 1.2, rate: 1 } },
  vaporwave: { timescale: { speed: 0.85, pitch: 0.85, rate: 1 } },
  '8d': { rotation: { rotationHz: 0.2 } },
  karaoke: { karaoke: { level: 1, monoLevel: 1, filterBand: 220, filterWidth: 100 } },
  tremolo: { tremolo: { frequency: 4, depth: 0.75 } },
  vibrato: { vibrato: { frequency: 4, depth: 0.75 } },
  lowpass: { lowPass: { smoothing: 20 } },
});

/**
 * @param {string} name
 * @returns {Record<string, unknown>}
 */
export function getFilterPreset(name) {
  if (typeof name !== 'string' || !Object.hasOwn(PRESETS, name)) {
    throw new RangeError(`Bilinmeyen filtre preseti: ${String(name)}`);
  }
  return structuredClone(PRESETS[name]);
}
