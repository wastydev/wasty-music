import { LIMITS } from '../config/constants.js';

/**
 * @typedef {Object} QueueTrack
 * @property {string} encoded
 * @property {string} title
 * @property {string} author
 * @property {string} uri
 * @property {number} duration
 * @property {boolean} isStream
 * @property {boolean} isSeekable
 * @property {string} source
 */

const LOOP_MODES = ['off', 'track', 'queue'];

export class QueueService {
  #current = null;
  #upcoming = [];
  #loop = 'off';
  #maxSize;

  constructor({ maxSize = LIMITS.QUEUE_MAX } = {}) {
    if (typeof maxSize !== 'number' || !Number.isInteger(maxSize) || maxSize < 1) {
      throw new RangeError(`maxSize geçersiz: ${String(maxSize)} (1 veya daha büyük tamsayı)`);
    }
    this.#maxSize = maxSize;
  }

  get current() {
    return this.#current;
  }

  get upcoming() {
    return [...this.#upcoming];
  }

  get size() {
    return this.#upcoming.length + (this.#current !== null ? 1 : 0);
  }

  get loop() {
    return this.#loop;
  }

  /**
   * Parçaları kuyruğa ekler. `front: true` ise kabul edilen parçalar sırayı
   * koruyarak upcoming'ın başına eklenir (/play next davranışı).
   * @param {QueueTrack[]} tracks
   * @param {{ front?: boolean }} [options]
   * @returns {{ added: number, skipped: number, accepted: QueueTrack[] }}
   */
  enqueueMany(tracks, { front = false } = {}) {
    if (!Array.isArray(tracks)) {
      throw new TypeError('enqueueMany: tracks array olmalı');
    }
    const capacity = Math.max(0, this.#maxSize - this.size);
    const accepted = tracks.slice(0, capacity);
    if (front) {
      this.#upcoming.unshift(...accepted);
    } else {
      for (const track of accepted) {
        this.#upcoming.push(track);
      }
    }
    return { added: accepted.length, skipped: tracks.length - accepted.length, accepted };
  }

  nextTrack() {
    if (this.#current !== null && this.#loop === 'track') {
      return this.#current;
    }
    if (this.#current !== null && this.#loop === 'queue') {
      this.#upcoming.push(this.#current);
    }
    if (this.#upcoming.length > 0) {
      this.#current = this.#upcoming.shift();
    } else {
      this.#current = null;
    }
    return this.#current;
  }

  advanceAfterSkip(count = 1) {
    if (!Number.isInteger(count) || count < 1 || count > LIMITS.SKIP_MAX) {
      throw new RangeError(
        `advanceAfterSkip: 1-${LIMITS.SKIP_MAX} arası tamsayı gerek, alınan: ${String(count)}`,
      );
    }
    if (this.#current === null) {
      return null;
    }
    this.#current = null;
    let drop = count - 1;
    while (drop > 0 && this.#upcoming.length > 0) {
      this.#upcoming.shift();
      drop -= 1;
    }
    if (this.#upcoming.length > 0) {
      this.#current = this.#upcoming.shift();
    }
    return this.#current;
  }

  setLoop(mode) {
    if (!LOOP_MODES.includes(mode)) {
      throw new RangeError(`setLoop: geçersiz mod '${String(mode)}' (off|track|queue)`);
    }
    this.#loop = mode;
  }

  /**
   * Sıradaki parçaları Fisher–Yates ile karıştırır.
   * @param {() => number} [random]
   * @returns {number} Karıştırılan sıradaki parça sayısı
   */
  shuffleUpcoming(random = Math.random) {
    const arr = [...this.#upcoming];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    this.#upcoming = arr;
    return arr.length;
  }

  removeAt(position1) {
    if (!Number.isInteger(position1) || position1 < 1 || position1 > this.#upcoming.length) {
      return null;
    }
    return this.#upcoming.splice(position1 - 1, 1)[0];
  }

  clearUpcoming() {
    const removed = this.#upcoming.length;
    this.#upcoming = [];
    return removed;
  }

  reset() {
    this.#current = null;
    this.#upcoming = [];
    this.#loop = 'off';
  }
}
