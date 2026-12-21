import test from 'node:test';
import assert from 'node:assert/strict';
import { QueueService } from '../src/services/queueService.js';

const tr = (id) => ({
  encoded: `e${id}`,
  title: `T${id}`,
  author: 'A',
  uri: `u${id}`,
  duration: 1000,
  isStream: false,
  isSeekable: true,
  source: 'youtube',
});

test('loop ve skip kuralları', () => {
  const q = new QueueService({ maxSize: 5 });
  const first = q.enqueueMany([tr(1), tr(2), tr(3), tr(4)]);
  assert.equal(first.added, 4);
  assert.equal(first.skipped, 0);
  assert.deepEqual(
    first.accepted.map((t) => t.title),
    ['T1', 'T2', 'T3', 'T4'],
  );
  assert.equal(q.nextTrack().title, 'T1');
  q.setLoop('queue');
  assert.equal(q.nextTrack().title, 'T2');
  q.setLoop('track');
  assert.equal(q.nextTrack().title, 'T2');
  assert.equal(q.advanceAfterSkip(2).title, 'T4');
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    ['T1'],
  );
  q.setLoop('off');
  assert.equal(q.nextTrack().title, 'T1');
  assert.equal(q.nextTrack(), null);
  assert.equal(q.current, null);
  assert.equal(q.size, 0);
});

test('kapasite sınırı', () => {
  const q = new QueueService({ maxSize: 3 });
  const over = q.enqueueMany([tr(1), tr(2), tr(3), tr(4)]);
  assert.equal(over.added, 3);
  assert.equal(over.skipped, 1);
  assert.deepEqual(
    over.accepted.map((t) => t.title),
    ['T1', 'T2', 'T3'],
  );
  assert.equal(q.size, 3);
});

test('shuffle, remove, clear ve reset', () => {
  const q = new QueueService();
  q.enqueueMany([tr(1), tr(2), tr(3), tr(4)]);
  q.nextTrack();
  q.shuffleUpcoming(() => 0);
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    ['T3', 'T4', 'T2'],
  );
  assert.equal(q.removeAt(2).title, 'T4');
  assert.equal(q.removeAt(99), null);
  assert.equal(q.clearUpcoming(), 2);
  assert.equal(q.current.title, 'T1');
  assert.equal(q.loop, 'off');
  q.reset();
  assert.equal(q.current, null);
  assert.equal(q.size, 0);
  assert.throws(() => q.advanceAfterSkip(0), RangeError);
});

test('setLoop geçersiz modu RangeError', () => {
  const q = new QueueService();
  assert.throws(() => q.setLoop('bogus'), RangeError);
  assert.doesNotThrow(() => q.setLoop('off'));
  assert.doesNotThrow(() => q.setLoop('track'));
  assert.doesNotThrow(() => q.setLoop('queue'));
  assert.equal(q.loop, 'queue');
  q.setLoop('off');
  assert.equal(q.loop, 'off');
});

test('advanceAfterSkip sayı doğrulaması ve current yoksa null', () => {
  const q = new QueueService();
  assert.throws(() => q.advanceAfterSkip(0), RangeError);
  assert.throws(() => q.advanceAfterSkip(51), RangeError);
  assert.throws(() => q.advanceAfterSkip(1.5), RangeError);
  assert.throws(() => q.advanceAfterSkip('2'), RangeError);
  assert.equal(q.advanceAfterSkip(1), null);
  q.enqueueMany([tr(1), tr(2)]);
  assert.equal(q.advanceAfterSkip(1), null);
  assert.equal(q.current, null);
  assert.equal(q.size, 2);
});

test('tam kuyruk kapasite ve fazlalık atlanır', () => {
  const q = new QueueService({ maxSize: 2 });
  const ok = q.enqueueMany([tr(1), tr(2)]);
  assert.equal(ok.added, 2);
  assert.equal(ok.skipped, 0);
  const full = q.enqueueMany([tr(3)]);
  assert.equal(full.added, 0);
  assert.equal(full.skipped, 1);
  assert.equal(full.accepted.length, 0);
  assert.equal(q.size, 2);
  assert.equal(q.upcoming.length, 2);
  assert.equal(q.current, null);
});

test('loop off sonunda nextTrack null döner', () => {
  const q = new QueueService();
  q.enqueueMany([tr(1)]);
  assert.equal(q.nextTrack().title, 'T1');
  assert.equal(q.nextTrack(), null);
  assert.equal(q.current, null);
  assert.equal(q.size, 0);
  assert.deepEqual(q.upcoming, []);
});

test('upcoming getter kopya döner', () => {
  const q = new QueueService();
  q.enqueueMany([tr(1), tr(2)]);
  const up = q.upcoming;
  up.pop();
  assert.equal(q.upcoming.length, 2);
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    ['T1', 'T2'],
  );
});

test('shuffleUpcoming dönüş değeri ve current sabit', () => {
  const q = new QueueService();
  q.enqueueMany([tr(1), tr(2)]);
  q.nextTrack();
  const n = q.shuffleUpcoming(() => 0);
  assert.equal(n, 1);
  assert.equal(q.current.title, 'T1');
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    ['T2'],
  );
});

test('advanceAfterSkip birden fazla atar', () => {
  const q = new QueueService();
  q.enqueueMany([tr(1), tr(2)]);
  assert.equal(q.nextTrack().title, 'T1');
  assert.equal(q.advanceAfterSkip(2), null);
  assert.equal(q.current, null);
  assert.equal(q.size, 0);
});

test('advanceAfterSkip loop uyumaz ve atlanan yeniden eklenmez', () => {
  const q = new QueueService();
  q.enqueueMany([tr(1), tr(2)]);
  q.nextTrack();
  q.setLoop('queue');
  assert.equal(q.advanceAfterSkip(1).title, 'T2');
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    [],
  );
  assert.equal(q.current.title, 'T2');
});

test('front ekleme: sırayı koruyarak upcoming başına ekler', () => {
  const q = new QueueService({ maxSize: 5 });
  q.enqueueMany([tr(1), tr(2)]);
  const res = q.enqueueMany([tr(3), tr(4)], { front: true });
  assert.equal(res.added, 2);
  assert.equal(res.skipped, 0);
  assert.deepEqual(
    res.accepted.map((t) => t.title),
    ['T3', 'T4'],
  );
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    ['T3', 'T4', 'T1', 'T2'],
  );
  assert.equal(q.nextTrack().title, 'T3');
});

test('front ekleme: kapasite sınırına saygı duyar', () => {
  const q = new QueueService({ maxSize: 3 });
  q.enqueueMany([tr(1), tr(2)]);
  const res = q.enqueueMany([tr(3), tr(4)], { front: true });
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 1);
  assert.deepEqual(
    res.accepted.map((t) => t.title),
    ['T3'],
  );
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    ['T3', 'T1', 'T2'],
  );
});

test('front ekleme: tam kuyrukta hiçbir parça kabul edilmez', () => {
  const q = new QueueService({ maxSize: 2 });
  q.enqueueMany([tr(1), tr(2)]);
  const res = q.enqueueMany([tr(3)], { front: true });
  assert.equal(res.added, 0);
  assert.equal(res.skipped, 1);
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    ['T1', 'T2'],
  );
});

test('front ekleme: boş kuyrukta normal eklemeyle aynı davranır', () => {
  const q = new QueueService();
  const res = q.enqueueMany([tr(1), tr(2)], { front: true });
  assert.equal(res.added, 2);
  assert.equal(res.skipped, 0);
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    ['T1', 'T2'],
  );
  assert.equal(q.nextTrack().title, 'T1');
});

test('front ekleme: options verilmezse varsayılan sona ekler', () => {
  const q = new QueueService();
  const res = q.enqueueMany([tr(1), tr(2)]);
  assert.equal(res.added, 2);
  assert.deepEqual(
    q.upcoming.map((t) => t.title),
    ['T1', 'T2'],
  );
});
